import fs from 'node:fs';

// Run a scripted native protocol peer. All tools and media pass through
// the exact same short-lived command that a terminal user receives.
export function installAuthor(executable,author){
  fs.writeFileSync(executable,String.raw`
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {createInterface} from 'node:readline';

if(process.argv.includes('--version')){console.log('1.10.0');process.exit();}
const flag=name=>process.argv.includes(name)?process.argv[process.argv.indexOf(name)+1]:undefined;
const [provider,...ids]=(flag('--model')??'mock/author').split('/');
const model={provider,id:ids.join('/')||'author',name:'Offline author',input:['text','image']};
const send=event=>console.log(JSON.stringify(event));
const author=(${author});
const sessionId=flag('--session')||randomUUID();
let file;
async function call(name,args={}){
  const r=spawnSync(process.execPath,[file,'--json',name,'-'],{input:JSON.stringify(args),encoding:'utf8',maxBuffer:64*1024*1024});
  assert(!r.error,r.error);
  assert(r.stdout,r.stderr);
  const result=JSON.parse(r.stdout);
  for(const b of result.content)if(b.file){
    assert.equal(path.dirname(b.file),path.dirname(file));
    b.data=fs.readFileSync(b.file).toString('base64');
  }
  return result;
}
const input=createInterface({input:process.stdin})[Symbol.asyncIterator]();
const receive=async()=>JSON.parse((await input.next()).value);
for await(const line of input){
  const {id,type,message:prompt,images=[]}=JSON.parse(line);
  send({type:'response',id,success:true,data:{sessionId,model,models:[model],thinkingLevel:flag('--thinking'),disposition:'started'}});
  if(type!=='prompt')continue;
  try{
    assert(!flag('--extension')&&!flag('--tools')&&!flag('--skill'));
    const row=prompt.split('\n').findLast(s=>s.includes("vb.mjs' list"));
    assert(row,'未收到临时工具连接');
    const quoted=row.slice(0,row.indexOf("' list")).split(" '").at(-1);
    file=quoted.replaceAll("'\\''","'").replaceAll("''","'");
    assert(path.isAbsolute(file)&&path.basename(file)==='vb.mjs'&&path.basename(path.dirname(file)).startsWith('vidbricks-turn-'));
    const text=await author({call,prompt,images,send,sessionId,flag,receive});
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
