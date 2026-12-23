// Standalone task client copied to a private directory for one live turn.
// Also used by the native MCP, CLI and plugin handoff. No daemon credentials.
import fs from 'node:fs';
import {randomUUID,createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {assertSkillManifest} from './skill-manifest.mjs';

const text=value=>({content:[{type:'text',text:value}]});
const expired=()=>Error('This VidBricks task has ended.');
export async function exchange(dir,name,args={},signal,inline=true){
  signal?.throwIfAborted();
  const heartbeat=path.join(dir,'heartbeat');
  function check(){
    const beat=fs.lstatSync(heartbeat,{throwIfNoEntry:false});
    if(!beat?.isFile()||Date.now()-beat.mtimeMs>90000)throw expired();
  }
  check();
  const catalog=JSON.parse(fs.readFileSync(path.join(dir,'catalog.json'),'utf8'));
  if(name==='list'){
    const rows=Object.entries(catalog).map(([key,v])=>key+'  '+v.description);
    if(catalog.video_frames||catalog.video_pick||catalog.video_audio)
      rows.push('--collect  Automatically follow media pages, returning ordered local files and receipts. Use before the tool name.');
    if(!Object.hasOwn(catalog,'context'))rows.unshift('context  Read the canonical VidBricks context for this turn.');
    if(!Object.hasOwn(catalog,'skill'))rows.splice(Object.hasOwn(catalog,'context')?1:1,0,'skill  Read the default VidBricks Skill loaded for this turn.');
    return text(rows.join('\n'));
  }
  if(name==='context')return text(fs.readFileSync(path.join(dir,'context.json'),'utf8'));
  if(name==='skill'){
    const value=fs.readFileSync(path.join(dir,'SKILL.md'),'utf8');
    const manifest=JSON.parse(fs.readFileSync(path.join(dir,'skill-manifest.json'),'utf8'));
    assertSkillManifest(manifest,{text:value});
    return text(value);
  }
  if(name==='help'){
    if(args.name==='context')return text(JSON.stringify({description:'Read the canonical VidBricks context for this turn.',inputSchema:{type:'object',properties:{},additionalProperties:false}},null,2));
    if(args.name==='skill')return text(JSON.stringify({description:'Read the default VidBricks Skill loaded for this turn.',inputSchema:{type:'object',properties:{},additionalProperties:false}},null,2));
    if(!Object.hasOwn(catalog,args.name))throw Error('Unknown tool. Run list.');
    return text(JSON.stringify(catalog[args.name],null,2));
  }
  if(!Object.hasOwn(catalog,name))throw Error('Unknown tool. Run list.');
  if(!args||Array.isArray(args)||typeof args!=='object')throw Error('Expected a JSON object');
  const file=path.join(dir,randomUUID());
  fs.writeFileSync(file+'.tmp',JSON.stringify({name,args}),{mode:0o600,flag:'wx'});
  fs.renameSync(file+'.tmp',file+'.req');
  let watcher,wake;
  const notify=()=>wake?.();
  try{
    try{
      watcher=fs.watch(dir,(_,name)=>{if(!name||name===path.basename(file)+'.res')notify();});
      watcher.on('error',notify);
    }catch{/* Poll when the filesystem has no notification support. */}
    signal?.addEventListener('abort',notify);
    while(!fs.existsSync(file+'.res')){
      signal?.throwIfAborted();
      check();
      await new Promise(resolve=>{
        const timer=setTimeout(resolve,watcher?350:55);
        wake=()=>{clearTimeout(timer);resolve();};
      });
    }
    signal?.throwIfAborted();
    const response=JSON.parse(fs.readFileSync(file+'.res','utf8'));
    fs.unlinkSync(file+'.res');
    if(response.error)throw Error(response.error);
    if(inline)for(const block of response.content??[]){
      if(!block.file)continue;
      if(!/^[0-9a-f]{64}\.(png|jpg|mp3|wav|webp|bin)$/.test(block.file))throw expired();
      const location=path.join(dir,block.file);
      if(!fs.lstatSync(location).isFile())throw expired();
      const bytes=fs.readFileSync(location);
      if(!block.file.startsWith(createHash('sha256').update(bytes).digest('hex')+'.'))throw expired();
      block.data=bytes.toString('base64');
    }
    return response;
  }finally{
    signal?.removeEventListener('abort',notify);
    watcher?.close();
    if(signal?.aborted)fs.rmSync(file+'.req',{force:true});
  }
}
function readInput(file){
  // Accept the UTF-8 and UTF-16 BOMs written by different PowerShell versions.
  const bytes=fs.readFileSync(file);
  if(bytes[0]===0xff&&bytes[1]===0xfe)return bytes.subarray(2).toString('utf16le');
  if(bytes[0]===0xfe&&bytes[1]===0xff)return bytes.subarray(2).swap16().toString('utf16le');
  return bytes.toString('utf8').replace(/^\uFEFF/,'');
}
// File delivery is local to the task CLI. The underlying calls still use
// the ordinary schemas, authorization, ledger and per-message byte budget.
export async function collectMedia(dir,name,args,signal){
  if(!['video_pick','video_frames','video_audio'].includes(name))throw Error('--collect requires a media tool');
  const cursor=name==='video_audio'?'from':'offset';
  const pages=[],content=[];
  let at=args[cursor]??0,revision=args.ifRevision;
  for(;;){
    signal?.throwIfAborted();
    try{
      const result=await exchange(dir,name,{...args,[cursor]:at,ifRevision:revision},signal,false);
      if(result.isError)throw Error(result.content.find(b=>b.text)?.text??'Media request failed');
      const details=result.details;
      if(!details?.revision||revision&&details.revision!==revision)throw Error('Media revision changed');
      revision=details.revision;
      const files=result.content.filter(b=>b.file);
      for(const block of files){
        if(!/^[0-9a-f]{64}\.(png|jpg|mp3|wav|webp|bin)$/.test(block.file))throw expired();
        const file=path.join(dir,block.file);
        if(!fs.lstatSync(file).isFile()||!block.file.startsWith(createHash('sha256').update(fs.readFileSync(file)).digest('hex')+'.'))throw expired();
      }
      const next=details.next;
      if(next!=null&&(!Number.isSafeInteger(next)||next<=at))throw Error('Invalid continuation');
      pages.push({...details,fileOffset:content.length,fileCount:files.length});
      content.push(...files);
      if(next==null)return {details:{revision,pages,complete:details.complete,returnedFiles:content.length},content};
      at=next;
    }catch(error){
      signal?.throwIfAborted();
      if(!pages.length)throw error;
      return {isError:true,details:{revision,pages,complete:false,returnedFiles:content.length,next:at,partialReason:error.message},content};
    }
  }
}
async function main(dir,[name='list',...input],structured,collect){
  const raw=input[0]==='-'?readInput(0):
    input.length===1&&input[0].startsWith('@')?readInput(input[0].slice(1)):input.join(' ');
  const builtIn=['list','help','context','skill'].includes(name);
  const help=['list','help'].includes(name);
  const response=collect?await collectMedia(dir,name,JSON.parse(raw||'{}')):await exchange(dir,help?(input.length?'help':'list'):name,help?{name:input[0]}:builtIn?{}:JSON.parse(raw||'{}'),undefined,structured);
  if(response.isError)process.exitCode=1;
  response.content=response.content.map(b=>b.file?{...b,file:path.join(dir,b.file)}:b);
  if(collect||structured&&!help)return JSON.stringify(response);
  return response.content.map(b=>b.file?JSON.stringify(b):b.text).join('\n');
}
const self=fileURLToPath(import.meta.url);
if(path.basename(self)==='vb.mjs'){
  const flags=process.argv.slice(2),structured=flags[0]==='--json';
  if(structured)flags.shift();
  const collect=flags[0]==='--collect';
  if(collect)flags.shift();
  try{console.log(await main(path.dirname(self),flags,structured,collect));}
  catch(error){
    if(structured)console.log(JSON.stringify({isError:true,content:[{type:'text',text:error.message}]}));
    else console.error(error.message);
    process.exitCode=1;
  }
}
