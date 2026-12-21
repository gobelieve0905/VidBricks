import {piLines} from './pi-stream.mjs';
import {selectionPreview} from './selection-preview.mjs';
import {authorTools} from './author-tools.mjs';
import {toolGuard,evidenceLedger,pictureTool,checkTool,writeTool} from './agent-feedback.mjs';
import {creationLoop} from './creation-loop.mjs';
import {hash} from './files.mjs';
import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {fileURLToPath} from 'node:url';

const tools = fileURLToPath(new URL('./pi-tools.mjs', import.meta.url));
const productionSkill=fileURLToPath(new URL('../skills/vidbricks/SKILL.md',import.meta.url));
const studioTools = fileURLToPath(new URL('./studio-generation-tools.mjs', import.meta.url));
const generationTools = fileURLToPath(new URL('./generation-tools.mjs', import.meta.url));
const flags = ['--mode', 'rpc', '--no-extensions', '--no-mcp', '--no-skills', '--no-context-files', '--no-prompt-templates', '--offline', '--no-approve'];
// Preview receipts are namespaced, so show the varying digest in the UI.
const shortRevision = value => value?.replace(/^preview:/,'').slice(0,8)??'';
const publicModel = model => model && ({provider: model.provider, id: model.id, name: model.name});

import {resolvePi,discoverPi} from './pi-runtime.mjs';
export {resolvePi};
export {modelUsage} from './model-usage.mjs';

async function requireModel(pi) {
  const state=await pi.call('get_state');
  const {models}=await pi.call('get_available_models');
  const catalog=models.find(m=>m.id===state.model?.id&&m.provider===state.model?.provider);
  if(!catalog)throw Error('请在 Pi 终端使用 /login 登录、/model 选择已配置模型。');
  if(catalog?.input?.includes('image'))return {...state,model:{...state.model,input:catalog.input}};
  return state;
}

export function connectPi(executable, cwd, args, candidate, onEvent = () => {}, ad=false,reuse=false,channel="",author=false) {
  const {command, prefix} = resolvePi(executable === 'pi' ? undefined : executable);
  const child = spawn(command, [...prefix, ...flags, ...args], {
    cwd, env: {...process.env, VIDBRICKS_PIPE:'1', VIDBRICKS_AUTHOR:author?'1':'0', VIDBRICKS_OBSERVE:channel, VIDBRICKS_LIBRARY:reuse?'1':'0', VIDBRICKS_AD_GUIDES:ad==='review'?'review':ad?'1':'0', VIDBRICKS_CANDIDATE: candidate ?? ''},
    stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true,
  });
  const pending = new Map();
  let diagnostics = '';
  let ended;
  let rejectExit;
  const exit = new Promise((_, reject) => { rejectExit = reject; });
  exit.catch(() => {});
  function fail(error) {
    if (ended) return;
    ended = error;
    for (const {reject, timer} of pending.values()) { clearTimeout(timer); reject(error); }
    pending.clear();
    rejectExit(error);
  }
  let status='';
  child.stderr.setEncoding('utf8').on('data', chunk => {
    diagnostics=(diagnostics+chunk).slice(-600);
    const lines=(status+chunk).split('\n');status=lines.pop().slice(-128);
    for(const line of lines){
      const m=/^VB_MEDIA (\d+) (\d+) (\d+)$/.exec(line);
      if(m)onEvent({type:'provider_input',images:+m[1],deferred:+m[2],bytes:+m[3]});
    }
  });
  child.stdin.on('error', fail);
  child.on('error', error => fail(Error(error.code === 'ENOENT' ? '未找到 Pi。请安装 Pi 或设置 VIDBRICKS_PI。' : error.message)));
  child.on('exit', code => fail(Error(`Pi 已退出 (${code ?? 'signal'})${diagnostics.trim() ? '，请检查 Pi 的版本和本地配置。' : '。'}`)));
  child.stdout.setEncoding('utf8').on('data',piLines(record=>{
      const request = pending.get(record.id);
      if (record.type === 'response' && request) {
        pending.delete(record.id);
        clearTimeout(request.timer);
        if (record.success) request.resolve(record.data);
        else request.reject(Error(record.error || 'Pi 未接受命令'));
      } else if (record.type !== 'response') onEvent(record);
  },error=>{fail(error);child.kill();}));
  function call(type, data = {}) {
    if (ended) return Promise.reject(ended);
    const id = randomUUID();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { pending.delete(id); reject(Error(`Pi 未及时回应 ${type}`)); }, type==='compact'?180_000:15_000);
      pending.set(id, {resolve, reject, timer});
      child.stdin.write(JSON.stringify({id, type, ...data}) + '\n');
    });
  }
  async function close() {
    if (!child.pid || child.exitCode !== null || child.signalCode !== null) return;
    const closed = once(child, 'close');
    const timer = setTimeout(() => child.kill('SIGKILL'), 1500);
    child.stdin.end();
    try { await closed; } finally { clearTimeout(timer); }
  }
  return {call, close, exit};
}

export async function requestPiText(options){
  if(!options.observe)return executePi(options);
  const {withObservationChannel}=await import('./observation-channel.mjs');
  return withObservationChannel(options.observe,options.signal,channel=>executePi({...options,channel}));
}
async function executePi({channel,audit,author=false,controller,executable, cwd, sessionFile, compact=false, model, prompt, signal, images, onImages, thinking, report, onSteer, onWrite, onModelEvent, studio = false, generation = false, ad = false, reuse = false, onProgress = () => {}}) {
  signal.throwIfAborted();
  const videoTools='video_list,video_assets,video_resources,video_pick,video_frames,video_audio,video_read,video_write,video_check,video_verify,video_guide';
  const args = generation || studio ? [
    ...(studio?['--no-session','--skill',productionSkill]:['--session-dir','.video-agent-sessions']),
    '--no-builtin-tools','--tools',videoTools+',video_append,video_patch,video_compute,video_task,video_context,video_image,'+Object.keys(authorTools).join(',')+(studio?',read,write,edit,ls,find,grep':',video_begin'),
    '--extension',studio?studioTools:generationTools
  ] : audit&&channel?['--no-session','--no-builtin-tools','--tools','video_pick,video_frames,video_audio',
    '--extension',fileURLToPath(new URL('./observation-tools.mjs',import.meta.url))]:['--no-session', '--no-tools'];
  if(sessionFile){
    if(args[0]!=='--no-session')throw Error('当前模式不允许切换会话');
    args.splice(0,1,'--session',sessionFile);
  }
  if(model&&(typeof model!=='string'||model.length>300||model.startsWith('-')))throw Error('模型选项无效');
  if (model) args.push('--model', model);
  if (thinking) {
    if (!['off','minimal','low','medium','high','xhigh','max'].includes(thinking)) throw Error('推理强度无效');
    args.push('--thinking',thinking);
  }
  const guard=toolGuard({author}),ledger=evidenceLedger();
  const loop=controller??creationLoop();
  let revision='',changedSinceCheck=false;
  let complete,reply,reasoning=0,characters=0,lastUpdate=0,finished=false,wrote=false;
  const pi = connectPi(executable, cwd, args, undefined, event => {
    onModelEvent?.(event);
    if(event.type==='provider_input')report?.({phase:'providerInput',images:event.images,deferred:event.deferred,imageBytes:event.bytes});
    const repeats=ledger.counts.repeatFrames;
    ledger.observe(event);
    const failure=guard(event);
    if(failure){
      report?.({phase:'commentary',text:failure.message});
      if(failure.stop){
        complete?.({limit:'已暂停同因重试，保留可恢复工作稿。'+failure.message});
        return;
      }
    }
    if(report&&event.type==='tool_execution_end'&&!event.isError){
      const {details:d={}}=event.result??{},name=event.toolName;
      let text;
      if((pictureTool(name)||d.captured)&&d.frames?.length)
        text=(d.asset??'当前稿')+' · 帧 '+d.frames.map(f=>f.frame).join('、')+' · '+shortRevision(d.revision)+
          (ledger.counts.repeatFrames>repeats?' · 重读 '+(ledger.counts.repeatFrames-repeats)+' 帧':'');
      else if(d.written?.length)text='已写入 '+d.written.slice(0,3).join('、')+' · '+shortRevision(d.revision);
      else if(name==='video_run'&&d.code===0)text='脚本运行完成 · '+d.language+' · 更新 '+d.changed+' 个工作文件';
      else if(name==='video_compute'&&d.inspect)text='场景试算完成，工作稿未变更';
      else if(name==='video_audio'&&d.levels?.length)text='已测量音频 '+(d.asset??'当前稿')+' · '+d.from+'–'+d.to+' 帧'+(d.truncated?'（已到素材末尾）':'')+'，未听评';
      else if(name==='video_image')text='重看初始附件 '+d.image;
      else if(checkTool(name)&&d.frames)text=(d.status==='preview'?'片段预览':'整片检查')+' · 帧 '+d.frames.join('、');
      if(text)report({phase:'commentary',text});
    }
    if(report&&event.type==='message_update'&&event.assistantMessageEvent?.type==='thinking_delta'){
      const first=reasoning===0;
      reasoning+=event.assistantMessageEvent.delta?.length||0;
      if(first||Date.now()-lastUpdate>=400){report({phase:'reasoning',reasoning});lastUpdate=Date.now();}
    }
    if (report && event.type==='message_update' && event.assistantMessageEvent?.type==='text_delta') {
      characters+=event.assistantMessageEvent.delta?.length||0;
      if(Date.now()-lastUpdate>=400){report({phase:'receiving',characters});lastUpdate=Date.now();}
    }
    if (event.type === 'tool_execution_start'){
      onProgress(event.toolName);
    }
    if((studio||audit)&&report&&event.type==='tool_execution_end'&&(pictureTool(event.toolName)||event.result?.details?.captured)&&!event.isError){
      const d=event.result?.details;
      const source=d?.asset||d?.layer||(d?.box&&(d.box.width!==d.width||d.box.height!==d.height)?'crop':undefined);
      const preview=selectionPreview(event.result,true);
      if(preview)report({phase:'stagePreview',...preview,...(source?{source}:{draft:true}),revision:shortRevision(event.result.details.revision),updated:Date.now()});
    }
    if(studio&&event.type==='tool_execution_update'&&checkTool(event.toolName)){
      const {details,content}=event.partialResult??{};
      const image=content?.find(b=>b.type==='image')?.data;
      if(image&&details?.frames?.length&&image.length<4000000)report?.({phase:'stagePreview',image,frames:details.frames});
      if(details?.progress)report?.({phase:'commentary',text:details.progress});
    }
    if(event.type==='auto_compaction_start')report?.({phase:'commentary',text:'Pi 正在压缩历史，当前工作稿保留'});
    if(studio&&event.type==='tool_execution_end'&&checkTool(event.toolName)&&event.isError){
      const image=event.result?.content?.find(b=>b.type==='image')?.data;
      const frames=event.result?.details?.frames;
      if(image&&frames?.length&&image.length<4000000)report?.({phase:'stagePreview',image,frames});
      changedSinceCheck=false;
      if(author)return; // The single consecutive-error guard already reported this call.
      const probe=loop.probe(event.result?.content?.[0]?.text,revision);
      if(probe.repeat){
        if(controller&&wrote)complete({handoff:probe.reason});
        else complete({limit:'工作稿与诊断均无变化，保留现有进度。'+probe.reason});
      }else report?.({phase:'retry',attempt:probe.failures+1,reason:probe.reason});
    }
    if(studio&&event.type==='tool_execution_end'&&checkTool(event.toolName)&&!event.isError){
      const {content,details}=event.result??{};
      const image=Array.isArray(content)&&content.find(b=>b?.type==='image'&&b.mimeType==='image/png')?.data;
      if(typeof image==='string'&&image.length&&Array.isArray(details?.frames)&&details.frames.length){
        if(changedSinceCheck)loop.rendered();
        if(image.length<4000000)report?.({phase:'stagePreview',image,frames:details.frames});
      }
      changedSinceCheck=false;
    }
    if (studio && event.type==='tool_execution_end' && writeTool(event.toolName) && !event.isError&&!event.result?.details?.inspect){
      const result=event.result?.content?.[0]?.text;
      try{
        const receipt=JSON.parse(result);
        if(Array.isArray(receipt.written)){
          wrote=true;
          if(receipt.written.length){
            changedSinceCheck=true;
            revision=receipt.revision??hash(JSON.stringify(receipt.written));
          }
        }
      }catch{} // Never promote diagnostic text to a write receipt.
    }
    if (event.type === 'message_end' && event.message?.role === 'assistant') {
      reply=event.message;
      // Only publish user-facing text blocks from tool turns, never reasoning blocks.
      if(studio&&report&&reply.stopReason==='toolUse'){
        for(const block of reply.content??[]){
          if(block.type!=='text'||typeof block.text!=='string')continue;
          const text=block.text.trim();
          if(text&&!/^[{`[<]/.test(text))report({phase:'commentary',text:text.slice(0,600)});
        }
      }
    }
    if (event.type === 'agent_settled') {finished=true;complete(event);}
  },ad,reuse,channel,author);
  const cancel = () => { void pi.close(); };
  signal.addEventListener('abort', cancel, {once: true});
  try {
    const state = await requireModel(pi);
    if (!state.model) throw Error('Pi 未配置模型。请先运行 vidbricks setup。');
    if(model?.includes('/')&&model!==state.model.provider+'/'+state.model.id)
      throw Error('Pi 当前模型与指定模型不一致，已在发送任务前停止');
    report?.({phase:'request',model:state.model.provider+'/'+state.model.id,thinking:state.thinkingLevel,
      supportsImages:state.model.input?.includes('image')});
    if(thinking && state.thinkingLevel!==thinking)throw Error('该模型不支持所选推理强度，请改用默认强度');
    if(compact&&sessionFile){
      await pi.call('compact');
      return '';
    }
    // A custom provider can omit modalities even when its endpoint takes images.
    // Forward explicit attachments to Pi and surface actual provider errors.
    // Ordinary steering waits for the current answer. Interrupt only that answer,
    // then continue in the very same Pi process with its original context and images.
    let message=prompt,first=true;
    for(;;){
      signal.throwIfAborted();
      finished=false;reply=undefined;characters=lastUpdate=0;
      const boundary=new Promise(resolve=>{complete=resolve;});
      const started=await pi.call('prompt',{message,...(first&&images?.length?{images}:{})});
      if(started?.disposition!=='started')throw Error('Pi 未启动生成请求');
      if(!first)report?.({phase:'redirected'});
      if(onSteer&&!finished)onSteer(text=>{
        if(finished||signal.aborted)throw Error('模型已完成本轮输出');
        finished=true;
        complete({redirect:text});
      });
      const result=await Promise.race([boundary,pi.exit]);
      onSteer?.(null);
      if(result.handoff){
        signal.throwIfAborted();
        report?.({phase:'commentary',text:'校验结果未变化，转到本地编译并定位失败阶段'});
        onWrite?.();return '';
      }
      if(result.limit)throw Error(result.limit);
      if(!result.redirect){
        if(result.aborted)throw Error('生成已停止');
        const overflow=reply?.stopReason==='error'&&/context[_ ]length|context window|prompt is too long|too many input tokens|context.*exceed|上下文.*超/i.test(reply.errorMessage);
        if(studio&&overflow&&!loop.stalled('compact',revision)){
          report?.({phase:'commentary',text:'正在压缩 Pi 历史，保留当前要求、进度和待验收项'});
          await pi.call('compact',{customInstructions:'保留用户全部要求、素材身份、当前工作阶段、决策、未修复问题与验证结果。不要重写已通过的图层。'});
          first=false;
          message='压缩后从当前工作稿继续。先用 video_task 读取状态，section="instruction" 分页取回完整本轮要求。'+
            (images?.length?'本轮共有 '+images.length+' 张图，按编号用 video_image({image:编号}) 分批查看全部所需原图。':'')+
            '保留已有修改，重新验收。';
          continue;
        }
        if(studio&&reply?.stopReason==='length'&&!loop.stalled('output',revision)){
          first=false;
          report?.({phase:'retry',reason:'上次输出被截断，保留工具会话并从已写入的进度继续'});
          message='上次输出达到长度上限。保持用户原要求和质量标准。'+
            (wrote?'先检查已写入的文件，只补齐未完成的部分。':'未完成的工具调用未保存，请重新提交完整数据。')+
            '复杂场景可用 video_append 分批添加独立图层，已存在的用 edit。完成后运行 video_check。若要求只返回差量，请只重发完整差量 JSON。';
          continue;
        }
        break;
      }
      report?.({phase:'redirecting'});
      await pi.call('abort');
      first=false;
      message=studio?'用户刚刚调整了要求。沿用之前的素材和未变的要求，继续修改组件源码和 scene.json，用 video_check 验收。\n'+result.redirect:'用户刚刚调整了本次要求。保留之前未变的要求、素材和输出格式，按以下最新要求直接返回完整 JSON 对象：\n'+result.redirect;
    }
    if (reply?.stopReason === 'error') {
      const reason=String(reply.errorMessage??'').replace(/Bearer\s+\S+|sk-[A-Za-z0-9_-]+/gi,'[redacted]').slice(0,600);
      throw Error(`模型请求失败。${reason||'请检查模型的登录、额度与网络。'}`);
    }
    if(reply?.stopReason==='length')throw Object.assign(Error('模型输出达到长度上限，结果被截断。请减少单次镜头数或换用支持更长输出的模型。'),{code:'PI_OUTPUT_LIMIT'});
    const answer = reply?.content?.filter(block => block.type === 'text').map(block => block.text).join('\n');
    if(onImages){
      const pictures=reply?.content?.filter(b=>b?.type==='image'&&typeof b.data==='string')??[];
      if(pictures.length){
        await onImages(pictures);
        return answer||'';
      }
    }
    if(wrote){onWrite?.();return answer??'';}
    if (!answer?.trim()) throw Error('模型未返回结果，请重试');
    return answer;
  } finally {
    onSteer?.(null);
    signal.removeEventListener('abort', cancel);
    await pi.close();
  }
}

export async function inspectPi(executable, cwd) {
  const runtime=discoverPi(executable==='pi'?undefined:executable);
  if(!runtime.command)return {models:[],source:runtime.source,
    status:runtime.timedOut||runtime.incompatible?'failed':runtime.disabled?'disabled':'missing'};
  const pi = connectPi(executable, cwd, ['--no-session', '--no-tools']);
  try {
    const [state, available] = await Promise.all([pi.call('get_state'), pi.call('get_available_models')]);
    const models=available.models.map(m=>({...publicModel(m),reasoning:m.reasoning,imageInput:m.input?.includes?.('image'),imageOutput:m.output?.includes?.('image')}));
    return {source:runtime.source,thinking:state.thinkingLevel,selected:models.find(m=>m.id===state.model?.id&&m.provider===state.model?.provider),models};
  } finally { await pi.close(); }
}

export async function runPi({executable, cwd, session, sessionDir, candidate, instruction, model, onProgress, signal}) {
  signal.throwIfAborted();
  let finish;
  const settled = new Promise(resolve => { finish = resolve; });
  let answer = '';
  let error = '';
  const pi = connectPi(executable, cwd, [
    '--session-dir', sessionDir, '--session-id', session,
    '--no-builtin-tools', '--tools', 'project_list,project_read,project_replace', '--extension', tools,
  ], candidate, event => {
    if (event.type === 'message_update' && event.assistantMessageEvent?.type === 'text_delta') {
      answer = (answer + event.assistantMessageEvent.delta).slice(-80_000);
      onProgress({answer});
    }
    if (event.type === 'tool_execution_start') onProgress({activity: event.toolName});
    if (event.type === 'message_end' && event.message?.role === 'assistant') {
      const message = event.message;
      const text = message.content?.filter(block => block.type === 'text').map(block => block.text).join('\n');
      if (text) answer = text.slice(0, 80_000);
      error = message.stopReason === 'error' ? (message.errorMessage ?? '模型请求失败') : '';
    }
    if (event.type === 'agent_settled') finish(event);
  });
  let cancelTimer;
  const cancel = () => {
    void pi.call('abort').catch(() => {});
    cancelTimer = setTimeout(() => void pi.close(), 2500);
  };
  signal.addEventListener('abort', cancel, {once: true});
  try {
    if (model) await pi.call('set_model', {provider: model.provider, modelId: model.id});
    const state = await requireModel(pi);
    if (!state.model) throw Error('Pi 没有可用模型，请在 CC Switch 和 Pi 中配置后重试');
    onProgress({model: publicModel(state.model)});
    signal.throwIfAborted();
    const started = await pi.call('prompt', {message: instruction});
    if (started?.disposition === 'started') {
      const result = await Promise.race([settled, pi.exit]);
      if (result.aborted) throw Error('任务已停止');
    } else if (started?.disposition !== 'handled') throw Error('Pi 未启动本次请求');
    signal.throwIfAborted();
    if (error) throw Error(error);
    return answer;
  } finally {
    clearTimeout(cancelTimer);
    signal.removeEventListener('abort', cancel);
    await pi.close();
  }
}
