import {execFile,spawnSync} from 'node:child_process';
import {promisify} from 'node:util';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {after,test} from 'node:test';
import {userBrief} from '../src/video-guide.mjs';
import {setTimeout as delay} from 'node:timers/promises';

const home=fs.mkdtempSync(path.join(os.tmpdir(),'vb native 测试-'));
process.env.VIDBRICKS_HOME=home;
for(const key of ['VIDBRICKS_AGENT','VIDBRICKS_PI'])delete process.env[key];
const {agentCatalog,searchFolders,profile,linkAgent,preferAgent,agentArguments,agentEnvironment,nativeLauncher,desktopAgents}=await import('../src/agent-catalog.mjs');
const {runAgent}=await import('../src/agents.mjs');
const {createWithAgent}=await import('../src/agent-task.mjs');
const {createAgentDraft}=await import('../src/agent-draft.mjs');
const {binding,bind,sessionId}=await import('../src/agent-sessions.mjs');
const {readJson}=await import('../src/files.mjs');
const {readRefinement}=await import('../src/refine-store.mjs');
const root=path.join(fs.realpathSync(home),'starter');
fs.cpSync(fileURLToPath(new URL('../starter/',import.meta.url)),root,{recursive:true,filter:source=>path.basename(source)!=='.vidbricks'});
const doc={manifest:readJson(path.join(root,'vidbricks-project.json')),values:readRefinement(root).values};
const composition='LayeredScene',scope={kind:'selection',ids:['cards:a:tile']};
const log=path.join(home,'requests.jsonl');
const fixture=fileURLToPath(new URL('./native-client-fixture.mjs',import.meta.url));
const requests=()=>fs.existsSync(log)?fs.readFileSync(log,'utf8').trim().split('\n').map(row=>JSON.parse(row)):[];
const options=(protocol,extra={})=>({signal:AbortSignal.timeout(45000),cwd:root,agent:'local-'+protocol,prompt:'本地测试',...extra});
after(()=>{
  if(fs.existsSync(log))for(const r of requests())if(r.failure)console.error(r.failure);
  fs.rmSync(home,{recursive:true,force:true});
});
test('无首选和失效的首选都不启动客户端，不回退到其他 Agent',()=>{
  for(const name of ['pi','codex','claude','acp']){
    linkAgent({id:'local-'+name,protocol:name,command:process.execPath,args:[fixture,name,log]});
  }
  const list=agentCatalog();
  assert.equal(list.preferred,'');
  assert.throws(()=>list.resolve(),/选择/);
  assert.throws(()=>list.resolve('local-pi','bad'),/变化/);
  assert.equal(fs.existsSync(log),false);
  assert(!JSON.stringify(list).includes('requests.jsonl'));
  preferAgent('local-acp');assert.equal(agentCatalog().preferred,'local-acp');
  preferAgent(null);
  assert.throws(()=>profile({id:'a',protocol:'pi',command:'./from-project'}));
  assert.throws(()=>profile({id:'a',protocol:'acp',command:process.execPath,args:['--api-key=xx']}));
});
test('macOS GUI、Windows npm 和 WSL 自定义路径不依赖本机账号',()=>{
  const folders=searchFolders({platform:'win32',home:'D:\\我的 资料',env:{Path:'C:\\Work;C:\\Work;.;relative;D:\\app\\node_modules\\.bin',APPDATA:'D:\\用户\\Roaming'}});
  assert.equal(folders[0],'C:\\Work');
  assert(folders.includes('D:\\用户\\Roaming\\npm'));
  assert(folders.includes('D:\\我的 资料\\.local\\bin'));
  assert(!folders.some(p=>p.includes('node_modules')||p==='relative'));
  const mac=searchFolders({platform:'darwin',home:'/Users/test',env:{},list:()=>['v2','v22.0.0']});
  assert(mac.includes('/opt/homebrew/bin'));
  assert(mac.includes('/Users/test/.nvm/versions/node/v22.0.0/bin'));
  assert.equal(profile({id:'work',protocol:'acp',wsl:'Ubuntu',command:'/home/me/bin/tool'}).wsl,'Ubuntu');
});
for(const protocol of ['acp','claude','codex','pi']){
  test(protocol+' 原生启动与接续，单个用户请求只发送一次',async()=>{
    const chat=randomUUID(),ctx=options(protocol,{composition,chat});
    const first=await runAgent(ctx);
    assert.equal(first.answer,'本地响应');assert(first.session);
    assert.equal(binding(root,composition,chat).session,first.session);
    const next=await runAgent({...ctx,prompt:'继续'});
    assert.equal(next.session,first.session);
    const turns=requests().filter(m=>m.active===first.session);
    assert.deepEqual(turns.map(r=>r.prompt),['本地测试','继续']);
    const launched=requests().filter(m=>m.protocol===protocol);
    assert.equal(launched.length,2);
    assert.equal(launched[0].cwd,fs.realpathSync(root));
    for(const {flags} of launched)assert(!flags.some(v=>/^--(?:no-|disable|tools|system-prompt|model|approval|sandbox|dangerously)/.test(v)));
    await assert.rejects(runAgent({...ctx,nativeSession:'another'}),/会话 ID/);
    await assert.rejects(runAgent({...ctx,agent:'external',handoff:async()=>{}}),/另一套/);
  });
}
test('各原生协议只暴露思考状态和对应的工具生命周期',async()=>{
  for(const protocol of ['acp','claude','codex','pi']){
    const events=[];
    await runAgent(options(protocol,{composition,chat:randomUUID(),prompt:'activity-stream',report:e=>events.push(e)}));
    const timeline=events.filter(e=>['reasoning','tool','nativeToolEnd'].includes(e.phase));
    assert.deepEqual(timeline.map(e=>e.phase),['reasoning','tool','nativeToolEnd'],protocol);
    assert.equal(timeline[1].call,timeline[2].call);
    assert.equal(timeline[2].status,'returned');
    assert.doesNotMatch(JSON.stringify(events),/PRIVATE/);
  }
});
test('ACP 只在能力声明后应用 VidBricks 选择的模型和推理强度',async()=>{
  const chat=randomUUID();
  const result=await runAgent(options('acp',{composition,chat,model:'local',thinking:'high'}));
  assert.equal(result.answer,'本地响应');
  const launch=requests().filter(row=>row.configOptions).at(-1);
  assert.deepEqual(launch.configOptions,[{configId:'model',value:'local'},{configId:'reasoning',value:'high'}]);
  assert.equal(requests().filter(row=>row.sessionNew).at(-1).sessionNew.mcpServers,undefined);
  const catalog=await runAgent(options('acp',{inspect:'catalog'}));
  assert.equal(catalog.models[0].id,'local');
  assert.deepEqual(catalog.models[0].efforts,['low','high']);
});

test('Codex 原生通道按轮次统计累计值，去掉重复报告并保留最后一次调用',async()=>{
  const events=[];
  const result=await runAgent(options('codex',{prompt:'offline-usage',chat:randomUUID(),report:e=>events.push(e)}));
  assert.equal(result.usage.totalTokens,55);
  assert.equal(result.usage.last.totalTokens,20);
  assert.equal(result.usage.updates,2);
  assert.equal(events.find(e=>e.phase==='nativeUsage').usage.cachedInputTokens,10);
});
test('Codex 新会话注入当前工程的 VidBricks MCP，并在能力握手中报告已配置',async()=>{
  const result=await runAgent(options('codex',{prompt:'mcp 注入',chat:randomUUID()}));
  assert.equal(result.capability.mcp,true);
  assert.equal(result.capability.mcpInjection,'configured');
  assert.deepEqual(result.capability.nativePermissions,{sandbox:'readOnly',workspaceWrite:false,network:false,approvalPolicy:'on-request'});
  const request=requests().findLast(row=>row.method==='thread/start'&&row.params?.config?.mcp_servers?.vidbricks)?.params;
  const server=request.config?.mcp_servers?.vidbricks;
  assert.equal(server.command,process.execPath);
  assert.equal(server.cwd,fs.realpathSync(root));
  assert.equal(server.args[0],fileURLToPath(new URL('../bin.mjs',import.meta.url)));
  assert.deepEqual(server.args.slice(1),['mcp',fs.realpathSync(root),'--stdio']);
});
test('ACP 未声明图片输入时仍把文字请求交给原生 Agent',async()=>{
  const result=await runAgent(options('acp',{prompt:'图片附件降级',images:[{mimeType:'image/png',data:'aGVsbG8='}]}));
  assert.equal(result.answer,'本地响应');
  assert.equal(requests().filter(row=>row.prompt).at(-1).prompt.split('\n',1)[0],'图片附件降级');
});
test('Pi 未声明图片输入时仍把文字请求交给原生 Agent',async()=>{
  const result=await runAgent(options('pi',{prompt:'Pi 图片附件降级',images:[{mimeType:'image/png',data:'aGVsbG8='}]}));
  assert.equal(result.answer,'本地响应');
  assert.equal(requests().filter(row=>row.prompt).at(-1).prompt.split('\n',1)[0],'Pi 图片附件降级');
});
test('Codex 本轮草稿工具连续请求无需重复确认，附带权限和复合命令仍走确认',async()=>{
  for(const isolate of [false,true]){
    const questions=[];
    const result=await createWithAgent(options('codex',{chat:randomUUID(),composition,prompt:'bridge-approvals',
      confirm:async q=>{questions.push(q.detail);return false;}}),{id:composition,doc,frame:0,isolate,scope});
    assert.deepEqual(questions.map(q=>q.split('\n').find(line=>/ (context|extra|probe)$/.test(line))?.split(' ').at(-1)).sort(),['context','extra','probe']);
    assert.match(questions.find(q=>q.includes(' probe')),/"network":\s*\{\s*"enabled": true/);
    assert.equal(result.answer,'accept,accept,accept,decline,decline,decline');
    assert.equal(result.capability.nativePermissions.workspaceWrite,false);
  }
});
test('ACP 的单次命令审批沿用相同任务身份校验，附加环境仍需确认',async()=>{
  const questions=[];
  const result=await createWithAgent(options('acp',{chat:randomUUID(),composition,prompt:'bridge-approvals',
    confirm:async q=>{questions.push(q.detail);return false;}}),{id:composition,doc,frame:0,scope});
  assert.equal(result.answer,'ok,ok,no');
  assert.equal(questions.length,1);
  assert.match(questions[0],/extra/);
});
test('Codex 权限随每次发送生效，续接可撤回，不写入新对话或全局设置',async()=>{
  const chat=randomUUID();
  const ask=codexAccess=>runAgent(options('codex',{chat,composition,codexAccess,prompt:'权限模式'}));
  const params=method=>requests().findLast(row=>row.method===method).params;
  const full=await ask('full');
  assert.equal(params('thread/start').sandbox,'danger-full-access');
  assert.equal(params('turn/start').approvalPolicy,'never');
  assert.equal(full.capability.nativePermissions.network,true);
  await ask('auto');
  assert.equal(params('thread/resume').approvalsReviewer,'auto_review');
  assert.equal(params('turn/start').sandboxPolicy.type,'workspaceWrite');
  assert.equal(params('turn/start').approvalPolicy,'on-request');
  await ask('manual');
  assert.equal(params('thread/resume').approvalsReviewer,'user');
  assert.equal(params('turn/start').sandboxPolicy.type,'readOnly');
  await ask();
  assert(!('sandbox' in params('thread/resume')));
  assert(!('approvalPolicy' in params('turn/start')));
  const before=requests().filter(r=>r.method==='turn/start').length;
  await assert.rejects(ask('unknown'),/未知的 Codex 权限模式/);
  linkAgent({id:'manual-only',protocol:'codex',command:process.execPath,args:[fixture,'codex',log,'--manual-only']});
  await assert.rejects(runAgent(options('codex',{agent:'manual-only',codexAccess:'auto'})),/未确认所选权限模式/);
  assert.equal(requests().filter(r=>r.method==='turn/start').length,before);
});
test('原生审批须逐次同意，未授权时拒绝，停止只中断当前请求',async()=>{
  const ctx=options('codex',{prompt:'approve-outside'});
  const inside=await runAgent({...ctx,prompt:'approve',confirm:async q=>q.detail==='echo hello'});
  assert.equal(inside.answer,'accept');
  assert.equal((await runAgent(ctx)).answer,'decline');
  const result=await runAgent({...ctx,confirm:async q=>q.detail==='cat /tmp/vidbricks-approval-outside'});
  assert.equal(result.answer,'accept');
  const c=new AbortController();
  const done=runAgent({...ctx,signal:c.signal,prompt:'stop',onSteer:fn=>{if(fn)setImmediate(()=>c.abort());}});
  await assert.rejects(done,/abort/i);
  await delay(50);
  assert(requests().some(row=>row.method==='turn/interrupt'));
});
test('Codex MCP elicitation 交给用户决定，不再静默拒绝',async()=>{
  const result=await runAgent(options('codex',{prompt:'elicitation-form',confirm:async question=>{
    assert.equal(question.kind,'text');
    assert.match(question.detail,/离线测试字段/);
    return '{"answer":"ok"}';
  }}));
  assert.equal(result.answer,'accept');
  assert.deepEqual(requests().filter(row=>row.elicitation).at(-1).elicitation,
    {action:'accept',content:{answer:'ok'},_meta:null});
});
test('固定选区可以多轮精修，越界、过期请求和直接应用均被拒绝',async()=>{
  const draft=await createAgentDraft({root,id:composition,doc,frame:25,scope,prompt:'修改',signal:AbortSignal.timeout(10000)});
  const {revision}=draft.context;
  try{
    await assert.rejects(draft.execute('studio_preview',{revision:'old',operations:[]}),/变化/);
    await assert.rejects(draft.execute('studio_preview',{revision,scope:{kind:'all'},operations:[{id:'scene:title',op:'layer',value:{opacity:0.25}}]}),/范围外/);
    await assert.rejects(draft.execute('studio_apply',{revision}));
    await assert.rejects(draft.execute('video_apply',{revision}));
    assert.equal(draft.snapshot().next,undefined);
  }finally{draft.close();}
});
test('Codex 编辑器新建和续接时绑定各自的临时任务，原生沙箱与审批由客户端决定',async()=>{
  const chat=randomUUID();
  for(const method of ['thread/start','thread/resume']){
    const result=await createWithAgent(options('codex',{chat,composition,prompt:'observe'}),{id:composition,doc,frame:25,scope});
    const params=requests().findLast(row=>row.method===method).params;
    const ticket=params.config.mcp_servers.vidbricks.env.VIDBRICKS_TASK_TICKET;
    assert.match(ticket,/^[a-f0-9-]{36}$/);
    assert(!('sandbox' in params)&&!('approvalPolicy' in params));
    assert.equal(result.capability.nativePermissions.workspaceWrite,false);
    assert.equal(JSON.parse(result.answer).composition,composition);
    const prompt=requests().findLast(row=>row.prompt).prompt;
    assert(prompt.includes(ticket));
    assert(!prompt.includes('【VidBricks 默认 Skill】'));
    if(method==='thread/start')assert.equal(params.developerInstructions,undefined);
  }
});
test('已有工程普通创作和精修在内外 Agent 都不加载默认 VidBricks Skill',async()=>{
  const chat=randomUUID();
  await createWithAgent(options('codex',{chat,composition,prompt:'ordinary-project-edit'}),{id:composition,doc,frame:25,scope});
  const start=requests().findLast(row=>row.method==='thread/start');
  assert.equal(start.params.developerInstructions,undefined);
  await createWithAgent({agent:'external',cwd:root,prompt:'ordinary-project-edit',handoff:async message=>{
    assert.doesNotMatch(message,/【VidBricks 默认 Skill】/);
    return {answer:'外部原生回复'};
  }},{id:composition,doc,frame:25,scope});
});
test('同一套任务工具可读取实际候选帧，重复修改选区，回收临时权限',async()=>{
  const result=await createWithAgent(options('acp',{prompt:'selection render'}),{id:composition,doc,frame:25,scope});
  assert.equal(result.answer,'已使用原生工具');
  assert.equal(result.draft.metrics.frameImages,1);
  assert.equal(result.draft.next.values.layers.LayeredScene.edits['cards:a:tile'].opacity,0.8);
  assert.equal(result.draft.affected.length,1);
  const file=requests().filter(m=>m.prompt).at(-1).prompt.split("'").find(s=>path.basename(s)==='vb.mjs');
  assert(file&&!fs.existsSync(file));
});
test('内置任务可在同一 ACP 会话中进行有界多轮观察',async()=>{
  const seen=[];
  const result=await createWithAgent(options('acp',{prompt:'第一轮观察',turnLoop:{maxTurns:2,
    observe({turn}){seen.push(turn);return turn===1?{prompt:'第二轮观察'}:{done:true};}}}),
    {id:composition,doc,frame:25,scope});
  assert.equal(result.turns,2);
  assert.deepEqual(seen,[1,2]);
  assert.equal(result.turnLoop.maxTurns,2);
});
test('整片编程临时工作区与终端交接均保留用户的控制权',async()=>{
  const config={id:composition,doc,settings:{width:640,height:360,fps:30,seconds:3}};
  const result=await createWithAgent(options('pi',{prompt:'full'}),config);
  const generated=result.draft.next.manifest.compositions[0].objects;
  assert.deepEqual(generated.slice(0,3).map(o=>o.id),['o0','o1','o2']);
  assert(generated.some(o=>o.audio),'作者请求自动配乐时应包含音频层');
  assert(result.draft.metrics.calculations>0);
  const external=await createWithAgent({agent:'external',cwd:root,prompt:'ask',handoff:async message=>{
    assert.match(message,/studio_preview/);return {answer:'外部回复'};
  }},config);
  assert.equal(external.answer,'外部回复');
  assert.equal(external.draft.next,undefined);
  assert.deepEqual(doc.values,readRefinement(root).values);
});

test('不同安装分别列出，显式选错路径不会压过其他客户端或执行本地命令',()=>{
  const first=path.join(home,'A bin'),second=path.join(home,'第二个 bin'),bad=path.join(home,'video','scripts');
  const exe=process.platform==='win32'?'codex.exe':'codex';
  for(const folder of [first,second,bad]){
    fs.mkdirSync(folder,{recursive:true});fs.writeFileSync(path.join(folder,exe),'not executed',{mode:0o700});
  }
  const catalog=agentCatalog({cwd:path.join(home,'video'),env:{PATH:[bad,first,second].join(path.delimiter),VIDBRICKS_PI:'off'},home,settings:{links:[]}});
  const options=catalog.agents.filter(a=>a.protocol==='codex'&&a.location?.startsWith(home));
  assert.equal(options.length,2);assert.equal(new Set(options.map(a=>a.identity)).size,2);
  assert(!options.some(a=>a.location.startsWith(bad)));
  assert.equal(catalog.preferred,'');
  const row=catalog.resolve('codex');
  assert.equal(row.location,path.join(first,exe));
  const env=agentEnvironment(row,{PATH:['.',first,'',path.join(home,'node_modules','.bin')].join(path.delimiter),CUSTOM:'personal'});
  assert.equal(env.CUSTOM,'personal');
  assert(!env.PATH.split(path.delimiter).some(v=>v==='.'||!v||v.endsWith('.bin')));
  const wsl={wsl:'Ubuntu work',prefix:['--distribution','Ubuntu work','--cd','.','--exec','/home/me/run','acp']};
  assert.equal(agentArguments(wsl,'/mnt/d/含 空格')[3],'/mnt/d/含 空格');
  assert.equal(agentArguments(wsl,'C:\\Project\\含 空格')[3],'/mnt/c/Project/含 空格');
  assert.equal(wsl.prefix[3],'.');
});
test('拒绝同一会话的并发写入，包括来自独立 CLI 进程的请求',()=>{
  const session=randomUUID(),ctx={cwd:root,composition,chat:randomUUID(),nativeSession:session};
  const row=agentCatalog().resolve('local-acp');
  const owner=bind(ctx,row);
  try{
    assert.throws(()=>bind({...ctx,chat:randomUUID()},row),/正在执行/);
    const src="import {bind} from "+JSON.stringify(new URL('../src/agent-sessions.mjs',import.meta.url).href)+
      ";const b=bind("+JSON.stringify({...ctx,chat:randomUUID()})+","+
      JSON.stringify({id:row.id,protocol:row.protocol,identity:row.identity})+");b.release();";
    const check=spawnSync(process.execPath,['--input-type=module','--eval',src],{encoding:'utf8'});
    assert.notEqual(check.status,0);assert.match(check.stderr,/正在执行/);
  }finally{owner.release();}
  const next=bind(ctx,row);next.release();
  for(const id of ['../state','latest','C:secret','--resume'])assert.throws(()=>sessionId(id));
});
test('59 秒工作稿不预分镜，任意批量编辑可跨整片写入和选区检查延续',async()=>{
  const ctrl=AbortSignal.timeout(90000);
  const task=await createAgentDraft({root,id:composition,doc,frame:26,scope:{kind:'all'},
    prompt:'59 秒，镜头数由我决定，画面中写 50x51 作为标签',signal:ctrl});
  const query=async(name,args={})=>JSON.parse((await task.execute(name,args)).content[0].text);
  try{
    const info=await query('video_task',{section:'instruction'});
    assert(!('count' in info.settings));
    const objects=Array.from({length:68},(_,i)=>({id:'card'+i,name:'卡片'+i,kind:'rectangle',size:[28,24],
      pivot:[30+(i%12)*49,50+Math.floor(i/12)*40],props:{tint:'#1674ef'}}));
    await query('video_write',{path:'scene.json',content:JSON.stringify({objects,width:640,height:360,seconds:59,fps:24})});
    const {settings}=await query('video_task');
    assert.deepEqual(settings,{width:640,height:360,fps:24,seconds:59});
    const selection=await query('studio_selection');
    assert.deepEqual(selection.canvas,{width:640,height:360,fps:24,duration:1416});
    assert.equal(selection.revision,task.context.revision);
    assert.deepEqual(selection.settings,settings);
    const hit=await query('studio_layers',{frame:1415,query:'card45'});
    assert(hit.rows.some(r=>r.id==='card45'));
    await query('studio_preview',{frame:1200,revision:task.context.revision,
      operations:objects.map(({id},index)=>({id,op:'layer',value:{opacity:35+index%40}}))});
    assert.equal(task.snapshot().affected.length,68);
    await query('video_patch',{patches:[{id:'card0',changes:{color:'#ff2244'}}]});
    const {next}=task.snapshot();
    assert.equal(next.values.layers[composition].edits.card45.opacity,40);
    assert.equal(next.manifest.compositions[0].objects[0].props.tint,'#ff2244');
    assert.equal(next.manifest.compositions[0].timing.duration,1416);
    assert(!('count' in (await query('video_task')).settings));
  }finally{task.close();}
});
test('交给原生 APP 后可直接使用本轮命令，暂存的文字和选区精确返回且命令及时失效',async()=>{
  let link;
  const result=await createWithAgent({agent:'external',cwd:root,prompt:'替换标题',handoff:async message=>{
    link=message.split("'").find(p=>path.basename(p)==='vb.mjs');
    if(link)link=path.normalize(link);
    assert(link);
    assert.equal(path.dirname(path.dirname(link)),fs.realpathSync(os.tmpdir()));
    assert(!link.startsWith(home+path.sep));
    const run=async(name,args={})=>JSON.parse((await promisify(execFile)(process.execPath,[link,name,JSON.stringify(args)])).stdout);
    const ctx=await run('studio_selection');
    assert.equal(ctx.frame,26);assert.equal(ctx.selectedLayers[0].id,'scene:title');
    assert(ctx.canvas.fps&&ctx.selectedLayers[0].name);
    const data=JSON.stringify({revision:ctx.revision,operations:[{id:'scene:title',op:'text',value:'外部会话标题'}]});
    const args=path.join(home,'修改 内容.json');
    fs.writeFileSync(args,'\uFEFF'+data,'utf16le');
    await promisify(execFile)(process.execPath,[link,'studio_preview','@'+args]);
    return {answer:'已处理'};
  }},{id:composition,doc,frame:26,scope:{kind:'selection',ids:['scene:title']}});
  assert.equal(result.draft.next.values.content['scene:title'].text,'外部会话标题');
  assert(!fs.existsSync(link));
});
test('新建工程的 CLI 使用同一套原生编程工具写出可重新打开的工程',async()=>{
  const dest=path.join(home,'CLI_制作');
  fs.cpSync(root,dest,{recursive:true,filter:source=>path.basename(source)!=='.vidbricks'});
  const {generateWithAgent}=await import('../src/agent-cli.mjs');
  const result=await generateWithAgent(options('acp',{cwd:dest,prompt:'full'}),[]);
  const saved=readJson(path.join(dest,'vidbricks-project.json'));
  assert.deepEqual(saved.compositions[0].objects.slice(0,3).map(o=>o.id),['o0','o1','o2']);
  assert(saved.compositions[0].objects.some(o=>o.audio),'作者请求自动配乐时应包含音频层');
  assert(result.metrics.calculations>0);
  assert.match(fs.readFileSync(path.join(dest,'GENERATION.md'),'utf8'),/原生工具/);
  const {checkDesktopProject}=await import('../src/migration.mjs');
  checkDesktopProject(dest);
});

test('生成音频只在保存时发布，丢弃、追改、保存失败和重名冲突不污染工程',async()=>{
  const {stageSounds,draftSounds}=await import('../runtime/staged-sound.mjs');
  const {assetFile,pendingAsset,releaseAssets}=await import('../src/content-project.mjs');
  const {listMedia}=await import('../runtime/media-library.mjs');
  const {persistAssets}=await import('../runtime/version-restore.mjs');
  const dir=fs.mkdtempSync(path.join(home,'audio-'));
  const task=await createAgentDraft({root:dir,id:composition,doc,prompt:'声音测试',signal:AbortSignal.timeout(30000)});
  let temporary;
  try{
    const sound={kind:'sfx',tracks:[{wave:'sine',notes:[[0,.25,44,.3,75]]}]};
    await task.execute('video_write',{path:'scene.json',content:JSON.stringify({objects:[
      {id:'screen',kind:'rectangle',size:['w','h']},{id:'chime',kind:'audio',sound}
    ]})});
    const {next,plan}=task.snapshot();
    const [item]=stageSounds(dir,next,plan.sounds);
    const key='public/'+item.path,target=path.join(dir,key);
    assert(!fs.existsSync(target));
    temporary=pendingAsset(dir,key)();
    assert.equal(assetFile(dir,key),temporary);
    assert.deepEqual(listMedia(dir,next.manifest).filter(f=>f.path===item.path),[item]);
    assert.deepEqual(draftSounds(dir,next),plan.sounds);
    assert.equal(draftSounds(dir,doc).size,0);
    assert.throws(()=>persistAssets(dir,next.manifest,next.values,()=>{throw Error('模拟保存失败');}),/模拟保存失败/);
    assert(!fs.existsSync(target));
    fs.writeFileSync(target,'本地原件');
    assert.throws(()=>persistAssets(dir,next.manifest,next.values,()=>{}),/已变化/);
    assert.equal(fs.readFileSync(target,'utf8'),'本地原件');
    fs.unlinkSync(target);
    assert.equal(persistAssets(dir,next.manifest,next.values,()=>true),true);
    assert.deepEqual(fs.readFileSync(target),plan.sounds.get(item.path));
  }finally{
    task.close();releaseAssets(dir);
    if(temporary)assert(!fs.existsSync(temporary));
  }
});

test('编辑器、Node 插件、扩展与命令行共享窗口工具目录，只由用户决定采用',async()=>{
  const {studio}=await import('../src/app-plugin.mjs');
  const {default:register}=await import('../src/studio-extension.mjs');
  const {taskTools}=await import('../src/agent-draft.mjs');
  const window=await studio.tools(),extension=new Map();
  register({registerTool:spec=>extension.set(spec.name,spec)});
  assert.deepEqual([...extension.keys()].sort(),Object.keys(window).sort());
  assert.deepEqual(Object.keys(taskTools).sort(),Object.keys(window).filter(n=>!['studio_task','studio_projects','studio_apply','video_apply'].includes(n)).sort());
  for(const [name,{inputSchema}] of Object.entries(taskTools)){
    assert(!('project' in inputSchema.properties));
    assert(!('windowId' in inputSchema.properties));
    const props=Object.keys(window[name].inputSchema.properties).filter(k=>!['project','windowId'].includes(k));
    assert.deepEqual(Object.keys(inputSchema.properties).sort(),props.sort(),name);
  }
  const r=await studio.tool('video_guide',{document:'workspace'});
  assert.match(r.content[0].text,/video_run/);
  await assert.rejects(studio.tool('constructor'),/没有此窗口工具/);
  const cli=await promisify(execFile)(process.execPath,[fileURLToPath(new URL('../bin.mjs',import.meta.url)),'app','tools'],{maxBuffer:8e6});
  assert.deepEqual(JSON.parse(cli.stdout),window);
});

test('CLI 按原文传递用户要求，只附加用户指定的分层与分组偏好',()=>{
  const raw='\n创作 59 秒短片，保持素材 A / B 的顺序？\n自行判断。\n';
  assert.equal(userBrief(raw),raw);
  assert.equal(userBrief(raw,{groupBy:'type'}),raw+'\n按同类元素分组');
  assert.match(userBrief(raw,{level:'l1',overrides:['主体/衣服=L3']}),/主体\/衣服":"L3"/);
  assert.throws(()=>userBrief(raw,{groupBy:'unknown'}),/group-by/);
});

test('工程精修能接收完整提案，服务重开后确认才保存，撤销和重试保留素材',async()=>{
  const {registerProject,proposalFile}=await import('../src/state.mjs');
  const {makeJobs}=await import('../src/jobs.mjs');
  const {commitProjectDraft}=await import('../src/agent-project.mjs');
  const {suggestRefinement}=await import('../src/refine-ai.mjs');
  const dir=fs.mkdtempSync(path.join(home,'audio job-'));
  for(const file of ['vidbricks-project.json','vidbricks-refine.json'])fs.copyFileSync(path.join(root,file),path.join(dir,file));
  const project=registerProject(dir,[]),jobs=makeJobs(),initial=readRefinement(dir);
  const request=await suggestRefinement({root:dir,signal:AbortSignal.timeout(30000),
    body:{...initial,agent:'local-acp',composition,instruction:'audio-change',frame:3},
    review:proposal=>jobs.review(project,proposal)});
  const {kind,jobId,media:[name],sessionId,nativeSession}=request;
  assert.equal(kind,'project');
  assert.equal(binding(dir,composition,sessionId).session,nativeSession);
  const target=path.join(dir,'public',name),scene=path.join(dir,'vidbricks-project.json');
  assert(!fs.existsSync(target));
  const fresh=makeJobs();
  assert.equal(fresh.proposal(project,jobId)[0].name,'vidbricks-project.json');
  const file=proposalFile(project.id,jobId);
  assert.throws(()=>commitProjectDraft(dir,file,false,()=>{throw Error('模拟中断');}),/模拟中断/);
  assert.deepEqual(readJson(scene),doc.manifest);
  assert(!fs.existsSync(target));
  fs.writeFileSync(target,'原件');
  assert.throws(()=>fresh.apply(project,jobId,false),/已变化/);
  assert.equal(fs.readFileSync(target,'utf8'),'原件');
  fs.unlinkSync(target);
  assert.equal(fresh.apply(project,jobId,false).status,'applied');
  assert.deepEqual(readJson(scene),request.next.manifest);
  assert.equal(fs.readFileSync(target).toString('ascii',0,4),'RIFF');
  assert.equal(fresh.apply(project,jobId,true).status,'review');
  assert.deepEqual(readJson(scene),doc.manifest);
  assert.equal(fresh.apply(project,jobId,false).status,'applied');
});

test('窗口声音交接只接受同一工程的临时凭据，隔离并发快照，接收后源窗口可断开',async()=>{
  const {transferSounds,receiveSounds,soundTickets,withSoundTickets}=await import('../runtime/staged-sound.mjs');
  const {pendingAsset,assetFile,releaseAssets}=await import('../src/content-project.mjs');
  const {hash}=await import('../src/files.mjs');
  const dir=fs.mkdtempSync(path.join(home,'send audio-')),other=fs.mkdtempSync(path.join(home,'reject audio-'));
  const bytes=Buffer.from('RIFF....WAVE PCM'),name='Media/VB-music-'+hash(bytes).slice(0,24)+'.wav';
  const manifest={compositions:[{asset:name}]},doc={manifest,values:{}},key='public/'+name;
  const packet=transferSounds(dir,doc,new Map([[name,bytes]]));
  const tickets=packet.tickets;
  try{
    assert(!JSON.stringify(tickets).includes(dir));
    assert.throws(()=>receiveSounds(other,manifest,tickets),/不可用/);
    assert.throws(()=>receiveSounds(dir,manifest,[{...tickets[0],id:'..'}]),/无效/);
    const read=withSoundTickets(dir,manifest,tickets,async()=>{
      await delay(20);
      assert.deepEqual(fs.readFileSync(assetFile(dir,key)),bytes);
    });
    assert.equal(pendingAsset(dir,key),undefined);
    await read;
    assert.equal(receiveSounds(dir,manifest,tickets)[0].path,name);
    packet.release();
    assert.throws(()=>receiveSounds(dir,manifest,tickets),/不可用/);
    assert.deepEqual(fs.readFileSync(assetFile(dir,key)),bytes);
    assert.notEqual(soundTickets(dir,doc)[0].id,tickets[0].id);
    assert(!fs.existsSync(path.join(dir,key)));
  }finally{releaseAssets(dir);packet.release();}
});

test('Pi 兼容旧 RPC 的空闲确认，现代协议等待客户端完成自动恢复，不代发消息',async()=>{
  for(const [prompt,reads] of [['old-rpc',2],['old-rpc-draining',3],['native-retry',1]]){
    const mark=requests().length;
    const output=await runAgent(options('pi',{prompt,signal:AbortSignal.timeout(6000)}));
    assert.equal(output.answer,'本地响应');
    const events=requests().slice(mark);
    assert.equal(events.filter(r=>r.method==='prompt').length,1);
    assert.equal(events.filter(r=>r.method==='get_state').length,reads);
  }
});

test('原生会话短指令通过 MCP、CLI 和插件交接同一选区和画面，拒绝跨工程、直接确认和过期访问',async()=>{
  const {InMemoryTransport}=await import('@modelcontextprotocol/sdk/inMemory.js');
  const {Client}=await import('@modelcontextprotocol/sdk/client/index.js');
  const {makeMcpServer}=await import('../src/mcp.mjs');
  const {studio}=await import('../src/app-plugin.mjs');
  const {studioTask}=await import('../src/studio-task.mjs');
  const server=makeMcpServer(root);
  const client=new Client({name:'offline-client',version:'1'});
  const [a,b]=InMemoryTransport.createLinkedPair();
  await server.connect(b);await client.connect(a);
  let ticket;
  const call=(tool,args={})=>client.callTool({name:'studio_task',arguments:{ticket,tool,args}});
  try{
    const raw='选中那一块，试试更轻的明暗';
    const result=await createWithAgent({agent:'external',cwd:root,prompt:raw,handoff:async(message,images,stop,invitation)=>{
      ticket=invitation;
      assert(message.includes(ticket));
      const request=await call('request');
      assert.equal(request.content[0].text,raw);
      const context=JSON.parse(request.content[1].text);
      assert.deepEqual(context.selection,scope.ids);
      const other=fs.mkdtempSync(path.join(home,'other-'));
      await assert.rejects(studioTask({ticket,tool:'request'},stop,other),/不属于/);
      const data=await promisify(execFile)(process.execPath,[fileURLToPath(new URL('../bin.mjs',import.meta.url)),'app','studio_task',JSON.stringify({ticket,tool:'studio_selection'})],
        {env:{...process.env,TEMP:home,TMP:home,TMPDIR:home}});
      assert.deepEqual(JSON.parse(JSON.parse(data.stdout).content[0].text),context);
      const action={revision:context.revision,operations:[{op:'layer',id:'cards:a:tile',value:{opacity:0.47}}]};
      const proposal=await studio.tool('studio_task',{ticket,tool:'studio_preview',args:action});
      assert(!proposal.isError);
      const scene=await call('video_pick',{source:'draft',frames:[25]});
      const image=scene.content.find(row=>row.type==='image');
      assert(image?.data?.length>100&&!image.file,JSON.stringify(scene.content[0]).slice(0,180));
      assert((await call('studio_apply',action)).isError);
      return {answer:'收到工作稿'};
    }},{id:composition,doc,frame:25,scope});
    assert.equal(result.draft.next.values.layers.LayeredScene.edits['cards:a:tile'].opacity,0.47);
    assert((await call('request')).isError);
    await assert.rejects(studio.tool('studio_task',{ticket,tool:'studio_selection'}),/已结束/);
    assert.deepEqual(fs.readdirSync(path.join(home,'turns')),[]);
    assert.deepEqual(doc.values,readRefinement(root).values);
  }finally{await client.close();await server.close();}
});

test('选区可直接使用脚本生成的 work 文件，追改复用源码，文件不得覆盖选区或提交旧版本',async()=>{
  const {hash}=await import('../src/files.mjs');
  const workspaceFile=path.join(home,'draft.work');
  const params={root,id:composition,doc,frame:25,scope,prompt:'根据选区写脚本',signal:AbortSignal.timeout(45000),workspaceFile};
  const task=await createAgentDraft(params);
  const workFile='work/文字 调整.json';
  const edit=JSON.stringify({operations:[{op:'layer',id:'cards:a:tile',value:{opacity:0.62}}]});
  const fileRevision=hash(Buffer.from(edit));
  try{
    const r=await task.execute('video_run',{language:'javascript',source:'await vb.writeText('+JSON.stringify(workFile)+','+JSON.stringify(edit)+');'});
    assert(!r.isError,r.content[0].text);
    const request={workFile,revision:task.context.revision};
    await assert.rejects(task.execute('studio_preview',{...request,fileRevision:'old'}),/工作文件已变化/);
    await task.execute('studio_preview',{...request,fileRevision});
    assert.equal(task.snapshot().next.values.layers[composition].edits[scope.ids[0]].opacity,0.62);
  }finally{task.close();}
  const again=await createAgentDraft(params);
  try{
    const request={workFile,revision:again.context.revision};
    await again.execute('studio_preview',{...request,fileRevision});
    const next=again.snapshot().next;
    assert.equal(next.values.layers[composition].edits[scope.ids[0]].opacity,0.62);
    const state=await again.execute('video_run',{language:'javascript',source:`
      const {composition,selection,scope,frame}=JSON.parse(await vb.readText('project/task.json'));
      const values=JSON.parse(await vb.readText('project/values.json'));
      const manifest=JSON.parse(await vb.readText('project/manifest.json'));
      if(scope.kind!=='selection'||frame!==25||!manifest.compositions.some(c=>c.id===composition)||
        values.layers[composition].edits[selection[0]].opacity!==0.62)throw Error('未取得选区的最新未保存值');
      return selection;
    `});
    assert(!state.isError,state.content[0].text);
    await again.execute('video_workspace',{action:'write',path:workFile,content:JSON.stringify({...JSON.parse(edit),scope:{kind:'all'}})});
    await assert.rejects(again.execute('studio_preview',request),/scope/);
    assert.deepEqual(again.snapshot().next,next);
  }finally{again.close();}
});

test('Windows 启动器使用原 npm 入口和相邻 Node，支持空格和非 ASCII 路径，不解释批处理或 shell 文本',()=>{
  const dir=fs.mkdtempSync(path.join(home,'安装 位置-'));
  const pkg=path.join(dir,'node_modules','opencode-ai');
  fs.mkdirSync(path.join(pkg,'bin'),{recursive:true});
  const launcher=path.join(dir,'opencode.cmd'),js=path.join(pkg,'bin','opencode'),node=path.join(dir,'node.exe');
  fs.writeFileSync(launcher,'@echo test');
  fs.writeFileSync(node,'never run');
  fs.writeFileSync(path.join(pkg,'package.json'),JSON.stringify({bin:{opencode:'bin/opencode'}}));
  const resolve=p=>nativeLauncher(p,undefined,'opencode',[],'win32');
  fs.writeFileSync(js,'#!/usr/bin/env node\n');
  assert.deepEqual(resolve(launcher),{command:node,prefix:[js]});
  fs.writeFileSync(js,'#!/bin/sh\n');
  assert.equal(resolve(launcher),undefined);
  for(const name of ['unknown.cmd','test.bat','test.ps1','test.txt']){
    const file=path.join(dir,name);
    fs.writeFileSync(file,'not a program');
    assert.equal(resolve(file),undefined);
  }
  assert.deepEqual(resolve(node),{command:node,prefix:[]});
  const env=agentEnvironment({nativePath:[dir]},{PWD:home,PATH:'',MY_PROFILE:'test'},dir);
  if(process.platform!=='win32')assert.equal(env.PWD,dir);
  assert.equal(env.MY_PROFILE,'test');
  assert.equal(env.PATH,dir);
});

test('手动连接 ACP 沿用所选程序的启动入口，外部会话和未知客户端不套用厂商参数',()=>{
  const folder=fs.mkdtempSync(path.join(home,'更多安装 '));
  for(const [base,expected] of [['opencode',['acp']],['gemini',['--acp']],['example',[]]]){
    const file=path.join(folder,base+(process.platform==='win32'?'.exe':''));
    fs.writeFileSync(file,'',{mode:0o700});
    const row=desktopAgents('acp',file).agents.find(a=>a.custom&&a.location===file);
    assert.deepEqual(agentCatalog().resolve(row.id).prefix,expected);
    assert.notEqual(agentCatalog().preferred,row.id);
    desktopAgents('unlink',row.id);
  }
});

test('本地服务的工程任务按会话保留脚本，切换会话不共享文件',async()=>{
  const {projectTask,readProposal}=await import('../src/agent-project.mjs');
  const {studioTask}=await import('../src/studio-task.mjs');
  const location=path.join(home,'工程追改'),chat=randomUUID();
  fs.cpSync(root,location,{recursive:true});
  const workFile='work/精修.json';
  const changes=JSON.stringify({operations:[{id:scope.ids[0],op:'layer',value:{opacity:43}}]});
  const proposal=path.join(home,'project-proposal.json');
  async function turn(session,fn){
    await projectTask({cwd:location,agent:'external',chat:session,signal:AbortSignal.timeout(30000),prompt:'检查选区',
      handoff:async(message,images,stop,ticket)=>{
        await fn((tool,args)=>studioTask({ticket,tool,args},stop,location));
        return {answer:'完成'};
      }},proposal,{composition,selection:scope.ids,frame:25});
  }
  await turn(chat,call=>call('video_workspace',{action:'write',path:workFile,content:changes}));
  await turn(randomUUID(),async call=>{
    const list=await call('video_workspace',{action:'list'});
    assert(!list.content[0].text.includes(workFile));
  });
  await turn(chat,async call=>{
    const data=await call('studio_selection');
    await call('studio_preview',{revision:JSON.parse(data.content[0].text).revision,workFile});
  });
  const pending=readProposal(proposal).changes.find(row=>row.name==='vidbricks-refine.json');
  assert.equal(JSON.parse(pending.after).layers[composition].edits[scope.ids[0]].opacity,43);
  assert.deepEqual(readRefinement(location).values,doc.values);
});

test('放弃试验保留原话、文件、观察和统计，重复失败后仍可自行换方法',async()=>{
  const signal=AbortSignal.timeout(30000),events=[];
  const task=await createAgentDraft({root,id:composition,doc,frame:26,signal,prompt:'自由试验，保留原话',report:e=>events.push(e)});
  const read=async(name,args)=>JSON.parse((await task.execute(name,args)).content[0].text);
  try{
    const path='work/try.ts',revision=task.context.revision;
    await task.execute('video_workspace',{action:'write',path,content:'return 42'});
    const original=await read('video_task',{section:'instruction'});
    await read('video_write',{path:'scene.json',content:JSON.stringify({seconds:10,objects:[{id:'test',kind:'ellipse',size:[16,20]}]})});
    await read('video_discard',{revision:task.snapshot().revision});
    assert.equal(task.snapshot().next,undefined);
    assert.deepEqual(await read('video_task',{section:'instruction'}),original);
    assert.match((await task.execute('video_workspace',{action:'read',path})).content[0].text,/return 42/);
    for(let i=0;i<6;i++)await assert.rejects(task.execute('studio_preview',{revision,operations:[{op:'text',id:'missing',value:'no'}]}));
    await task.execute('studio_preview',{revision,operations:[{id:'scene:title',op:'text',value:'新的尝试'}]});
    assert.equal(task.snapshot().next.values.content['scene:title'].text,'新的尝试');
    const {counts}=await read('video_task',{section:'evidence'});
    assert.equal(counts.writes,2);
    assert.equal(counts.toolErrors,6);
    assert.equal(counts.repeatedErrors,5);
    assert.deepEqual(task.snapshot().metrics,counts);
    assert.equal(events.filter(e=>e.phase==='draftChanged').length,2);
    assert.equal(events.filter(e=>e.phase==='toolFailed').length,6);
  }finally{task.close();}
});

test('复制工程只有旧历史时不静默借用其他用户的首选客户端',async()=>{
  const {assistant,remember}=await import('../runtime/assistant.mjs');
  const directory=path.join(home,'移机工程');
  fs.cpSync(root,directory,{recursive:true});
  const session=randomUUID(),ctx={directory,signal:AbortSignal.timeout(15000)};
  remember(directory,{session,composition,native:true,nativeSession:randomUUID(),agent:'other',prompt:'旧用户的对话'});
  const count=requests().length;
  preferAgent('local-acp');
  try{
    const data=await assistant(ctx,{action:'agents',id:composition,session});
    assert.equal(data.needsConnection,true);
    assert.equal(data.preferred,'');
    await assert.rejects(assistant(ctx,{action:'refine',prompt:'继续',doc,id:composition,session}),/原生会话/);
    assert.equal(requests().length,count);
    assert.equal((await assistant(ctx,{action:'agents',id:composition,session:randomUUID()})).preferred,'local-acp');
  }finally{preferAgent(null);}
});

test('整片创作同步会话和工具的规格，精修与显式设置保留原值',async()=>{
  const base={width:640,height:360,fps:30,seconds:3};
  const manual={width:800,height:800,fps:25,seconds:10};
  for(const [prompt,extra,expected] of [
    ['制作烘焙教程，输出1280×720，时长18秒，24fps',{}, {width:1280,height:720,fps:24,seconds:18}],
    ['设计巡演海报动画，画布900x1200，时长7秒',{}, {...base,width:900,height:1200,seconds:7}],
    ['只改标题，参考图1280x720，片头持续2秒',{scope},base],
    ['做一个 1920x1080 的短片，时长25秒',{settings:manual},manual],
    ['素材是1920x1080，保留原片时长',{},base],
    ['修改字幕，输出1920x1080，时长5秒',{creation:false},base]
  ]){
    const draft=await createAgentDraft({root,id:composition,doc,prompt,creation:true,...extra,signal:AbortSignal.timeout(10000)});
    try{
      assert.deepEqual(draft.context.settings,expected,prompt);
      const info=JSON.parse((await draft.execute('video_task',{})).content[0].text);
      assert.deepEqual(info.settings,expected,prompt);
    }finally{draft.close();}
  }
});

test('Claude 原生多题按问题文本回传，取消后不允许工具执行',async()=>{
  const ask=async confirm=>JSON.parse((await runAgent(options('claude',{prompt:'choose-shots',confirm}))).answer);
  const value=await ask(q=>{
    assert.equal(q.kind,'text');
    assert(q.allowOther);
    if(q.multiple)return ['海浪','脚步'];
    assert.equal(q.descriptions[0],'远景');return '码头';
  });
  assert.equal(value.behavior,'allow');
  assert.equal(value.updatedInput.questions.length,2);
  assert.deepEqual(value.updatedInput.answers,{'先拍哪里？':'码头','保留哪些声音？':'海浪, 脚步'});
  assert.equal((await ask(q=>q.multiple?null:'林间')).behavior,'deny');
  assert.equal((await ask(()=>true)).behavior,'deny');
});

test('Codex 选项说明与自填、Pi 多行预填均按原生标识回复',async()=>{
  const codex=await runAgent(options('codex',{prompt:'choose-canvas',confirm:q=>{
    assert(q.allowOther);
    assert.deepEqual(q.descriptions,['16:9','9:16']);return '方形';
  }}));
  assert.deepEqual(JSON.parse(codex.answer),{format:{answers:['方形']}});
  const pi=await runAgent(options('pi',{prompt:'edit-caption',confirm:q=>q.prefill.replace('四','五')}));
  assert.deepEqual(JSON.parse(pi.answer),{type:'extension_ui_response',id:'line',value:'北海道\n第五天'});
});

test('ACP 仅有持续选项时布尔回复和取消不记住决定，显式选项保留原 ID',async()=>{
  for(const value of [true,false,null,'never','remember']){
    const result=await runAgent(options('acp',{prompt:'permission-options',confirm:q=>{
      assert.equal(q.decisions[0].label,'始终允许查询');return value;
    }}));
    assert.deepEqual(JSON.parse(result.answer).outcome,typeof value==='string'?
      {outcome:'selected',optionId:value}:{outcome:'cancelled'});
  }
});

test('ACP 表单区分提交、非法值、拒绝与取消',async()=>{
  for(const [value,action] of [['{"count":2,"style":"day"}','accept'],['{"count":0}','decline'],['','decline'],[null,'cancel']]){
    const result=await runAgent(options('acp',{prompt:'product-form',confirm:q=>{
      assert.deepEqual(q.fields[1].choices,['day','night']);return value;
    }}));
    const form=JSON.parse(result.answer);
    assert.equal(form.action,action);
    if(action==='accept')assert.deepEqual(form.content,JSON.parse(value));
  }
});

test('ACP 撤回请求时移除待答卡片，返回取消并忽略过期回复',async()=>{
  const {interactions}=await import('../src/agent-interactions.mjs');
  const controller=new AbortController(),prompts=interactions(controller.signal);
  let id;
  const result=await runAgent(options('acp',{prompt:'withdraw-form',confirm:(q,stop)=>{
    const promise=prompts.confirm(q,stop);
    id=prompts.question().id;
    return promise;
  }}));
  assert.ok(id);
  assert.equal(prompts.question(),undefined);
  assert.equal(prompts.answer(id,'{"title":"too late"}'),false);
  assert.deepEqual(JSON.parse(result.answer),{action:'cancel'});
});

test('Codex 只展示允许的网络审批范围，不能用布尔值授权整个会话',async()=>{
  const prompt='native-network';
  const grant=await runAgent(options('codex',{prompt,confirm:q=>{
    assert.match(q.detail,/example\.invalid/);
    assert.deepEqual(q.decisions.map(d=>d.kind),['reject_once','allow_session','stop_turn']);
    return q.decisions[1].id;
  }}));
  assert.equal(grant.answer,'acceptForSession');
  assert.equal((await runAgent(options('codex',{prompt,confirm:()=>true}))).answer,'decline');
});

test('Codex 平铺 MCP 和 Claude 控制流表单接收结构化多选',async()=>{
  const result=await runAgent(options('codex',{prompt:'native-form',confirm:q=>{
    assert.equal(q.fields[0].type,'array');return JSON.stringify({tracks:['right','left']});
  }}));
  assert.equal(result.answer,'accept');
  assert.deepEqual(requests().findLast(r=>r.elicitation).elicitation.content,{tracks:['right','left']});
  const claude=await runAgent(options('claude',{prompt:'claude-form',confirm:q=>{
    assert.equal(q.detail,'配色');return JSON.stringify({colors:['红','绿']});
  }}));
  assert.deepEqual(JSON.parse(claude.answer),{action:'accept',content:{colors:['红','绿']}});
});

test('Codex 追加核对目标轮次，Claude 合并与单独回复都等待正确消息 ID',async()=>{
  for(const [protocol,prompt] of [['codex','stream-ok'],['codex','stream-wrong'],['claude','stream-merged'],['claude','stream-split']]){
    let pending;
    const result=await runAgent(options(protocol,{prompt,signal:AbortSignal.timeout(6000),onSteer:(send,mode)=>{
      if(!send||pending)return;
      if(protocol==='claude')assert.equal(mode,'session');
      pending=send('加入旁白').then(()=>true,e=>e.message);
    }}));
    assert.equal(result.answer,'加入旁白');
    if(prompt==='stream-wrong')assert.match(await pending,/未确认/);
    else assert.equal(await pending,true);
  }
});

test('ACP v2 按插入回执与空闲状态收尾，支持执行中追加、整条更新与会话续接',async()=>{
  linkAgent({id:'streaming-acp',protocol:'acp',command:process.execPath,args:[fixture,'acp',log,'--v2']});
  let pending;
  const ctx=options('acp',{agent:'streaming-acp',composition,chat:randomUUID(),signal:AbortSignal.timeout(6000)});
  const task=await runAgent({...ctx,prompt:'stream-lesson',onSteer:(send,mode)=>{
    if(!send||pending)return;
    assert.equal(mode,'session');
    pending=send('只保留最后一步');
  }});
  assert.ok((await pending).messageId);
  assert.equal(task.answer,'只保留最后一步');
  const next=await runAgent({...ctx,prompt:'配上讲解'});
  assert.equal(next.session,task.session);
  assert.equal(next.answer,'配上讲解');
  assert.equal(requests().findLast(r=>r.method==='session/resume').params.sessionId,task.session);
  await runAgent(options('acp',{onSteer:send=>assert.equal(send,null)}));
});

test('Claude 同意一次与记住规则严格区分，取消后不写入规则',async()=>{
  const ask=async confirm=>JSON.parse((await runAgent(options('claude',{prompt:'claude-permission',confirm}))).answer);
  for(const value of [false,null,'unknown'])assert.equal((await ask(()=>value)).behavior,'deny');
  assert.deepEqual(await ask(()=>true),{behavior:'allow',updatedInput:{file_path:'guide.md'}});
  for(const [i,destination] of ['session','localSettings'].entries()){
    const result=await ask(q=>{
      assert.deepEqual(q.decisions.map(d=>d.kind),['allow_once','allow_session','allow_always','reject_once']);
      return q.decisions[i+1].id;
    });
    assert.deepEqual(result.updatedPermissions,[{type:'addRules',behavior:'allow',destination,rules:[{toolName:'Read',ruleContent:'guide.md'}]}]);
  }
});

test('Claude 先收自填内容，再据此询问多选，追问取消不放行工具',async()=>{
  for(const value of [null,['近景','远景']]){
    const titles=[];
    const result=await runAgent(options('claude',{prompt:'dynamic-claude',confirm:q=>{
      titles.push(q.detail);
      return q.multiple?value:'玻璃工坊';
    }}));
    assert.deepEqual(titles,['选择主题','为玻璃工坊选择细节']);
    const reply=JSON.parse(result.answer);
    if(value)assert.equal(reply.updatedInput.answers[titles[1]],'近景, 远景');
    else assert.equal(reply.behavior,'deny');
  }
});

test('ACP v2 审批显示原生标题、用途和参数，只回传明确选择的标识',async()=>{
  linkAgent({id:'approval-acp',protocol:'acp',command:process.execPath,args:[fixture,'acp',log,'--v2']});
  const result=await runAgent(options('acp',{agent:'approval-acp',prompt:'permission-v2',signal:AbortSignal.timeout(6000),confirm:q=>{
    assert.match(q.title,/读取文档/);assert.match(q.detail,/制作片头字幕/);assert.match(q.detail,/intro.md/);
    return q.decisions[0].id;
  }}));
  assert.deepEqual(JSON.parse(result.answer),{outcome:{outcome:'selected',optionId:'no'}});
});
