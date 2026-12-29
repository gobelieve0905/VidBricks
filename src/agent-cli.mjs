import fs from 'node:fs';
import path from 'node:path';
import {createInterface} from 'node:readline/promises';
import {agentCatalog,linkAgent,unlinkAgent,preferAgent,setProjectExternalLauncher,clearProjectExternalLauncher} from './agent-catalog.mjs';
import {runAgent} from './agents.mjs';
import {createWithAgent} from './agent-task.mjs';
import {readJson} from './files.mjs';
import {readRefinement} from './refine-store.mjs';
import {rememberArt,persistArt} from '../runtime/generated-art.mjs';
import {publishSounds} from '../runtime/agent-sound.mjs';
import {checkDrawings} from './check-drawings.mjs';
import {inCopy} from '../runtime/trial.mjs';
import {saveProject} from '../runtime/src/project.mjs';
import {schema} from '../runtime/src/schema.mjs';
import {describeAgentTransport} from './agent-transport.mjs';
import {replyImages} from './agent-reply-images.mjs';
import {privateTempDirectory} from './state.mjs';

export const usage='vidbricks agents [list | use <id> | clear | check <id> | sessions <id> | launcher set --protocol acp|claude|codex|pi|terminal --command <PATH命令或工程相对入口> [-- ...启动参数] | launcher clear | link <id> --protocol acp|claude|codex|pi --path <绝对路径> [--name <名称>] [--wsl <发行版>] [-- ...启动参数] | unlink <id>]';
export async function agentCommand(args,take){
  const sub=args.shift()??'list';
  if(sub==='launcher'){
    const action=args.shift();
    if(action==='clear'&&!args.length)clearProjectExternalLauncher(process.cwd());
    else if(action==='set'){
      const at=args.indexOf('--');
      const extra=at<0?[]:args.splice(at).slice(1);
      const protocol=take(args,'--protocol'),command=take(args,'--command')??take(args,'--path');
      if(args.length)throw Error(usage);
      setProjectExternalLauncher(process.cwd(),{protocol,command,args:extra});
    }else throw Error(usage);
  }else if(sub==='link'){
    const at=args.indexOf('--');
    const extra=at<0?[]:args.splice(at).slice(1);
    const protocol=take(args,'--protocol'),command=take(args,'--path'),name=take(args,'--name'),wsl=take(args,'--wsl');
    if(args.length!==1)throw Error(usage);
    linkAgent({id:args[0],name,protocol,command,args:extra,wsl});
  }else if(sub==='unlink'&&args.length===1)unlinkAgent(args[0]);
  else if(sub==='use'&&args.length===1)preferAgent(args[0],agentCatalog({cwd:process.cwd()}));
  else if(sub==='clear'&&!args.length)preferAgent(null);
  else if(['check','sessions'].includes(sub)&&args.length===1)
    return runAgent({cwd:process.cwd(),agent:args[0],inspect:sub==='sessions'?'sessions':'models'});
  else if(sub!=='list'||args.length)throw Error(usage);
  return agentCatalog({cwd:process.cwd()});
}
async function terminalQuestion(q,signal){
  const {kind,title,detail,choices,design,images,decisions,descriptions,multiple,fields,scope}=q;
  if(!process.stdin.isTTY||!process.stdout.isTTY)return null;
  const input=createInterface({input:process.stdin,output:process.stdout});
  // Never print control sequences supplied by an Agent.
  const printable=s=>String(s??'').replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/g,'');
  let gallery;
  try{
    if(design){
      gallery=privateTempDirectory('vidbricks-design-');
      for(const [i,image] of images.entries()){
        const file=path.join(gallery,(i+1)+(image.mimeType==='image/png'?'.png':'.jpg'));
        fs.writeFileSync(file,Buffer.from(image.data,'base64'),{flag:'wx',mode:0o600});
        console.log(printable(file));
      }
    }
    console.log([title,detail].filter(Boolean).map(printable).join('\n'));
    if(decisions){
      for(const [i,d] of decisions.entries())console.log(i+1,printable(d.kind),printable(d.label));
      const line=await input.question('输入授权选项编号，回车取消。always 表示记住此决定 > ',{signal});
      return decisions[Number(line)-1]?.id??null;
    }
    if(fields){
      console.log(printable(JSON.stringify(fields,null,2)));
      return input.question('按字段填写 JSON，回车拒绝 > ',{signal});
    }
    if(choices?.length){
      choices.forEach((c,i)=>console.log(i+1,printable(c),printable(descriptions?.[i])));
      const line=await input.question((multiple?'多选用逗号分开':'选择编号')+(q.allowOther?'，也可直接填写':'')+'，回车取消 > ',{signal});
      if(!line.trim())return null;
      const values=(multiple?line.split(','):[line]).map(s=>choices[Number(s)-1]??(q.allowOther?s.trim():null));
      if(values.some(v=>!v))return null;
      return multiple?values:values[0];
    }
    if(q.prefill||q.placeholder)console.log(printable(q.prefill||q.placeholder));
    const value=await input.question(design?'查看以上临时图片后，确认设计稿？ [y/N] ':kind==='confirm'?(scope==='turn'?'允许本轮? [y/N] ':'仅允许本次? [y/N] '):'> ',{signal});
    return kind==='confirm'?/^(y|yes)$/i.test(value.trim()):value;
  }finally{input.close();if(gallery)fs.rmSync(gallery,{recursive:true,force:true});}
}

function freeImageExtension(mimeType){
  return ({'image/png':'png','image/jpeg':'jpg','image/webp':'webp','image/gif':'gif','image/avif':'avif'})[mimeType]??'bin';
}

function saveFreeCreationArtifacts(root,{answer,prompt,result,imageStore,assets=[]}){
  const generated=path.join(root,'generated');
  const images=[];
  const values=imageStore?.values?.()??[];
  if(values.length)fs.mkdirSync(generated,{recursive:true,mode:0o700});
  for(const [index,image] of values.entries()){
    if(!image?.data||typeof image.data!=='string')continue;
    const stem=`image-${String(index+1).padStart(3,'0')}`,extension=freeImageExtension(image.mimeType);
    let file=`${stem}.${extension}`,suffix=2;
    while(fs.existsSync(path.join(generated,file)))file=`${stem}-${suffix++}.${extension}`;
    const relative=path.posix.join('generated',file);
    fs.writeFileSync(path.join(root,relative),Buffer.from(image.data,'base64'),{flag:'wx',mode:0o600});
    images.push({path:relative,mimeType:image.mimeType});
  }
  const workspace=result.projectVersion?.workspace;
  const metadata={schema:'vidbricks.free-creation.v1',mode:'free-creation',prompt:String(prompt??''),
    createdAt:new Date().toISOString(),assets:[...assets],images,
    workspaceChanges:result.workspaceChanges??[],files:workspace?.files?.map(row=>row.path)??[]};
  const metadataFile=path.join(root,'free-creation.json');
  if(!fs.existsSync(metadataFile))fs.writeFileSync(metadataFile,JSON.stringify(metadata,null,2)+'\n',{flag:'wx',mode:0o600});
  const answerFile=path.join(root,'FREE-CREATION.md');
  if(!fs.existsSync(answerFile))fs.writeFileSync(answerFile,String(answer??'')+'\n',{flag:'wx',mode:0o600});
  return {images,metadata};
}

export async function generateWithAgent(options,assets){
  const {cwd:root,signal}=options;
  if(options.freeCreation===true){
    // Raw creation deliberately bypasses project manifest, draft validation,
    // media-library import and dependency installation. The Agent owns the
    // normal workspace and can save source, generated images and videos there.
    let pending=Promise.resolve();
    function confirm(q,stop){
      const active=stop?AbortSignal.any([signal,stop]):signal;
      const reply=pending.then(()=>{active.throwIfAborted();return terminalQuestion(q,active);});
      pending=reply.catch(()=>{});
      return reply;
    }
    const defaultHandoff=async(message,images,stop,ticket,target)=>{
      const transport=target?.runSpec?describeAgentTransport(target):undefined;
      const runtimeInfo=transport&&['',`【Agent Host Runtime】`,`工作区：${transport.workspaceRoot}`,`运行目录：${transport.cwd}`,
        `Bridge：${transport.appBridge}`,`可启动：${transport.launchable?'是':'否'}`].join('\n');
      const answer=await confirm({title:transport?.autoStarted?'外部 Agent 已启动，完成后按回车取回工作稿':'请复制到原生会话，完成后按回车取回工作稿',
        detail:message+(runtimeInfo??'')});
      if(answer==null)throw Error('外部交接需要交互终端');
      return {answer};
    };
    const handoff=options.handoff??defaultHandoff;
    const confirmDesign=process.stdin.isTTY&&process.stdout.isTTY?confirm:options.confirmDesign;
    const imageStore=options.replyImages??replyImages();
    const result=await createWithAgent({...options,confirm,confirmDesign,handoff,replyImages:imageStore},
      {standalone:true,references:Array.isArray(assets)?assets:[]});
    signal.throwIfAborted();
    if(!result.draft||result.draft.previewOnly)
      throw Error(result.draft?.issue||result.answer||'自由创作任务未完成');
    const artifacts=saveFreeCreationArtifacts(root,{answer:result.answer,prompt:options.prompt,result,imageStore,assets});
    return {session:result.session,metrics:result.draft?.metrics,freeCreation:true,
      workspaceVersion:result.projectVersion?.id,workspaceChanges:result.workspaceChanges??[],
      images:artifacts.images,artifacts:artifacts.metadata};
  }
  const manifest=readJson(path.join(root,'vidbricks-project.json'));
  const {values,revision}=readRefinement(root);
  const id=manifest.compositions[0].id;
  // A terminal has one input stream. Keep simultaneous native permission
  // requests separate so one keystroke cannot approve two commands.
  let pending=Promise.resolve();
  function confirm(q,stop){
    const active=stop?AbortSignal.any([signal,stop]):signal;
    const reply=pending.then(()=>{active.throwIfAborted();return terminalQuestion(q,active);});
    pending=reply.catch(()=>{});
    return reply;
  }
  const handoff=async(message,images,stop,ticket,target)=>{
    const transport=target?.runSpec?describeAgentTransport(target):undefined;
    const runtimeInfo=transport&&[
      '',
      '【VidBricks Agent Host Runtime】',
      `工作区：${transport.workspaceRoot}`,
      `运行目录：${transport.cwd}`,
      `Bridge：${transport.appBridge}`,
      `可启动：${transport.launchable?'是':'否'}`
    ].join('\n');
    const answer=await confirm({title:transport?.autoStarted?'外部 Agent 已启动，完成后按回车取回工作稿':'请复制到原生会话，完成后按回车取回工作稿',detail:message+(runtimeInfo??'')});
    if(answer==null)throw Error('外部交接需要交互终端');
    return {answer};
  };
  const confirmDesign=process.stdin.isTTY&&process.stdout.isTTY?confirm:options.confirmDesign;
  const {answer,draft,session}=await createWithAgent({...options,confirm,confirmDesign,handoff},{id,doc:{manifest,values},references:assets});
  signal.throwIfAborted();
  const {next,plan,sources}=draft;
  if(!next||draft.previewOnly)throw Error(draft.issue||answer||'没有收到可编辑的工作稿');
  if(plan?.sounds?.size)await publishSounds(root,next.manifest,plan.sounds,next.manifest.compositions[0],plan.assets);
  if(sources?.size){
    await inCopy(root,next,checkDrawings,[],sources);
    rememberArt(root,next.manifest,sources);
  }
  const state={job:{manifest},registry:schema(manifest)};
  signal.throwIfAborted();
  persistArt(root,state,next.manifest,registry=>saveProject(root,registry,{revision,...next,expected:manifest}));
  fs.writeFileSync(path.join(root,'GENERATION.md'),answer+'\n',{flag:'wx'});
  return {session,metrics:draft.metrics};
}
