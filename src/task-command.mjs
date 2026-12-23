import fs from 'node:fs';
import path from 'node:path';

// Only the literal argument forms emitted by the task launcher. Never
// interpret shell syntax, expand variables, or run the supplied command.
function literals(line,windows){
  if(typeof line!=='string'||/[\r\n\0]/.test(line))return;
  if(windows){
    if(!/^&[ \t]+/.test(line)||/[‘’“”]/.test(line))return;
    line=line.slice(1);
  }
  const token=windows?/'(?:[^']|'')*'|[a-zA-Z0-9_.:/\\-]+/y:
    /'(?:[^']|'\\'')*'|"[^"\\$\x60!]*"|[a-zA-Z0-9_./:+-]+/y;
  const words=[];
  for(let i=0;i<line.length;){
    if(/[ \t]/.test(line[i])){i++;continue;}
    token.lastIndex=i;
    const word=token.exec(line)?.[0];
    if(!word)return;
    i+=word.length;
    if(i<line.length&&!/[ \t]/.test(line[i]))return;
    words.push(word.startsWith("'")?word.slice(1,-1).replaceAll(windows?"''":"'\\''","'"):
      word.startsWith('"')?word.slice(1,-1):word);
  }
  return words;
}

function argumentsOf(command,windows){
  const wrapper=windows?/^(?:[A-Za-z]:\\Windows\\System32\\WindowsPowerShell\\v1\.0\\powershell\.exe) -(?:Command|c) /i:
    /^\/bin\/(?:zsh|bash|sh) -l?c /;
  if(Array.isArray(command)){
    if(!command.every(s=>typeof s==='string'))return;
    const prefix=command[0]+' '+command[1]+' ';
    if(command.length===3&&prefix.match(wrapper)?.[0]===prefix&&!/\s/.test(command[1]))
      return literals(command[2],windows);
    return command;
  }
  if(typeof command!=='string')return;
  const prefix=command.match(wrapper)?.[0];
  if(prefix){
    // app-server also sends the shell argv rendered as a single display string.
    const body=command.slice(prefix.length);
    if(body.startsWith('"')){
      if(/[$\x60!]/.test(body))return;
      const decoded=JSON.parse(body);
      if(JSON.stringify(decoded)!==body)return;
      return literals(decoded,windows);
    }
    const words=literals(body,false);
    if(words?.length===1)return literals(words[0],windows);
    return;
  }
  return literals(command,windows);
}

function isTaskCommand(command,{cwd,file,catalog}){
  const argv=argumentsOf(command,process.platform==='win32');
  if(!argv||argv[0]!==process.execPath||!argv[1]||argv[1].startsWith('-'))return false;
  const relative=path.relative(cwd,file);
  if(![file,relative,'.'+path.sep+relative].includes(argv[1]))return false;
  let i=2;
  if(['--files','--json'].includes(argv[i]))i++;
  if(argv[i]==='--collect')i++;
  const name=argv[i++]??'list',arg=argv[i];
  if(argv.length>i+1)return false;
  if(name==='help')return arg===undefined||Object.hasOwn(catalog,arg);
  if(name==='list'||name==='probe')return arg===undefined;
  if(!Object.hasOwn(catalog,name))return false;
  if(arg===undefined)return true;
  if(!arg.startsWith('{'))return false;
  const data=JSON.parse(arg);
  return !!data&&typeof data==='object'&&!Array.isArray(data);
}

// Pin the launcher and its only local import to the host distribution.
// Never trust a matching filename, the model's justification or a prefix.
export function taskCommandGuard({root,file,catalog,own,stop}){
  const folder=path.dirname(file);
  const scripts=[[file,'agent-tool.mjs'],[path.join(folder,'skill-manifest.mjs'),'skill-manifest.mjs']]
    .map(([dest,source])=>[dest,fs.readFileSync(new URL(source,import.meta.url))]);
  const cwd=fs.realpathSync(root);
  return (command,dir)=>{
    try{
      if(stop.aborted||!dir||!path.isAbsolute(dir)||fs.realpathSync(dir)!==cwd||!own()||
         path.dirname(folder)!==path.join(cwd,'.vidbricks','agent-turns')||
         fs.realpathSync(folder)!==folder||!isTaskCommand(command,{cwd,file,catalog}))return false;
      for(const [dest,expected] of scripts){
        const stat=fs.lstatSync(dest);
        if(!stat.isFile()||stat.size!==expected.length||!fs.readFileSync(dest).equals(expected))return false;
      }
      return ['catalog.json','context.json','heartbeat','SKILL.md','skill-manifest.json'].every(name=>{
        const stat=fs.lstatSync(path.join(folder,name),{throwIfNoEntry:false});
        return !stat||stat.isFile();
      });
    }catch{return false;}
  };
}
