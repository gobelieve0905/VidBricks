import fs from 'node:fs';
import path from 'node:path';
import {createInterface} from 'node:readline/promises';
import {agentCatalog,linkAgent,unlinkAgent,preferAgent} from './agent-catalog.mjs';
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

export const usage='vidbricks agents [list | use <id> | clear | check <id> | sessions <id> | link <id> --protocol acp|claude|codex|pi --path <绝对路径> [--name <名称>] [--wsl <发行版>] [-- ...启动参数] | unlink <id>]';
export async function agentCommand(args,take){
  const sub=args.shift()??'list';
  if(sub==='link'){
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
async function terminalQuestion({kind,title,detail,choices},signal){
  if(!process.stdin.isTTY||!process.stdout.isTTY)return null;
  const input=createInterface({input:process.stdin,output:process.stdout});
  // Never print control sequences supplied by an Agent.
  const printable=s=>String(s??'').replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/g,'');
  try{
    console.log([title,detail,...choices??[]].map(printable).join('\n'));
    const value=await input.question(kind==='confirm'?'仅允许本次? [y/N] ':'> ',{signal});
    return kind==='confirm'?/^(y|yes)$/i.test(value.trim()):value;
  }finally{input.close();}
}
export async function generateWithAgent(options,assets){
  const {cwd:root,signal}=options;
  const manifest=readJson(path.join(root,'vidbricks-project.json'));
  const {values,revision}=readRefinement(root);
  const id=manifest.compositions[0].id;
  // A terminal has one input stream. Keep simultaneous native permission
  // requests separate so one keystroke cannot approve two commands.
  let pending=Promise.resolve();
  function confirm(q){
    const reply=pending.then(()=>{signal.throwIfAborted();return terminalQuestion(q,signal);});
    pending=reply.catch(()=>{});
    return reply;
  }
  const handoff=async message=>{
    const answer=await confirm({title:'请复制到原生会话，完成后按回车取回工作稿',detail:message});
    if(answer==null)throw Error('外部交接需要交互终端');
    return {answer};
  };
  const {answer,draft,session}=await createWithAgent({...options,confirm,handoff},{id,doc:{manifest,values},references:assets});
  signal.throwIfAborted();
  const {next,plan,sources}=draft;
  if(!next)throw Error(answer||'没有收到可编辑的工作稿');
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
