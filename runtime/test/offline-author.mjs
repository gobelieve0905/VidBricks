import fs from 'node:fs';

// Replace only the model's decisions. Load the caller's actual Pi extension,
// including when the caller is the installed desktop runtime.
export function installAuthor(executable,author){
  fs.writeFileSync(executable,String.raw`
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
import {createInterface} from 'node:readline';

if(process.argv.includes('--version')){console.log('1.10.0');process.exit();}
const flag=name=>process.argv.includes(name)?process.argv[process.argv.indexOf(name)+1]:undefined;
const [provider,...ids]=(flag('--model')??'mock/author').split('/');
const model={provider,id:ids.join('/')||'author',name:'Offline author',input:['text','image']};
const send=event=>console.log(JSON.stringify(event));
const author=(${author});
const tools=new Map(),hooks=new Map();
const controller=new AbortController();
let index=0;
async function call(toolName,args={}){
  controller.signal.throwIfAborted();
  assert(tools.has(toolName),'未注册的制作工具 '+toolName);
  assert(flag('--tools').split(',').includes(toolName),'Pi 未开放 '+toolName);
  const event={toolName,toolCallId:'offline-'+(++index)};
  send({...event,type:'tool_execution_start',args});
  let result;
  try{
    result=await tools.get(toolName).execute(event.toolCallId,args,controller.signal,
      partialResult=>send({...event,type:'tool_execution_update',partialResult}));
  }catch(error){
    result={isError:true,content:[{type:'text',text:error.message}],details:{}};
  }
  const isError=!!result.isError;
  hooks.get('tool_result')?.({...event,...result,isError,input:args},{abort:()=>controller.abort()});
  send({...event,type:'tool_execution_end',result,isError});
  return result;
}
for await(const line of createInterface({input:process.stdin})){
  const {id,type,message:prompt,images=[]}=JSON.parse(line);
  send({type:'response',id,success:true,data:{model,models:[model],thinkingLevel:flag('--thinking'),disposition:'started'}});
  if(type!=='prompt')continue;
  try{
    assert.equal(process.env.VIDBRICKS_AUTHOR,'1');
    const register=(await import(pathToFileURL(flag('--extension')))).default;
    register({registerTool:t=>tools.set(t.name,t),on:(name,callback)=>hooks.set(name,callback)});
    hooks.get('agent_start')?.();
    const text=await author({call,prompt,images});
    assert.equal(typeof text,'string');
    send({type:'message_end',message:{role:'assistant',stopReason:'stop',content:[{type:'text',text}],
      usage:{input:38,cacheRead:11,cacheWrite:0,output:27}}});
  }catch(error){
    fs.writeFileSync(import.meta.filename+'.log',String(error.stack),{mode:0o600});
    send({type:'message_end',message:{role:'assistant',stopReason:'error',errorMessage:error.message}});
  }
  send({type:'agent_settled'});
}
`,{mode:0o600});
}
