import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {hash} from './files.mjs';
import {buildIdentity,validTestTag} from '../runtime/build-identity.mjs';
import {skillManifest} from './skill-manifest.mjs';
import {stateDir,stateDirFallback} from './state.mjs';

// Inspect package-owned files only. Never import or launch a project's CLI
// to determine which implementation it carries.
const probes=['skills/vidbricks/SKILL.md','src/agent-task.mjs','src/agent-tool.mjs',
  'src/agent-workspace-view.mjs','runtime/observations.mjs','runtime/src/editor/agent-controls.mjs'];
function regular(base,relative){
  let current=base;
  for(const part of relative.split('/')){
    current=path.join(current,part);
    const stat=fs.lstatSync(current,{throwIfNoEntry:false});
    if(!stat)return;
    if(stat.isSymbolicLink())throw Error('路径经过符号链接');
  }
  const stat=fs.lstatSync(current);
  if(!stat.isFile()||stat.nlink!==1)throw Error('文件类型无效');
  return current;
}
export function runtimeDiagnostic(project,{inspectArchive=false}={}){
  const manifest=skillManifest();
  const root=path.dirname(import.meta.dirname);
  const identity=buildIdentity();
  const local=Object.fromEntries(probes.map(file=>[file,hash(fs.readFileSync(path.join(root,file)))]));
  local[probes[0]]=manifest.primary.sha256;
  const active={...identity,skill:manifest.primary.sha256,skillSource:manifest.source,probes:local,
    stateDir,stateDirFallback};
  try{
    const base='node_modules/vidbricks/';
    const unpacked=base+'offline/'+base;
    const directory=regular(project,unpacked+'bin.mjs')?unpacked:base;
    if(!regular(project,directory+'bin.mjs'))return {active,projectCli:{status:'missing'}};
    const archive=regular(project,directory+'runtime.tar.gz');
    if(archive&&!inspectArchive)return {active,projectCli:{status:'compressed',verified:false}};
    const read=file=>{
      if(archive){
        const tar=process.platform==='win32'?path.join(process.env.SystemRoot,'System32/tar.exe'):'/usr/bin/tar';
        return execFileSync(tar,['-xzOf',archive,base+file],{maxBuffer:4194304,timeout:12000,windowsHide:true,stdio:['ignore','pipe','pipe']});
      }
      const location=regular(project,directory+file);
      if(!location||fs.statSync(location).size>4194304)return null;
      return fs.readFileSync(location);
    };
    const metadata=JSON.parse(read('package.json')??'{}');
    const testTag=validTestTag(metadata.vidbricksTestTag)?metadata.vidbricksTestTag:undefined;
    const version=typeof metadata.version==='string'&&/^\d+\.\d+\.\d+$/.test(metadata.version)?metadata.version:undefined;
    const found=Object.fromEntries(probes.map(file=>{
      const data=read(file);
      return [file,data?hash(data):null];
    }));
    const different=probes.filter(file=>found[file]!==local[file]);
    if(version!==identity.version||testTag!==identity.testTag)different.push('package.json');
    return {active,projectCli:{version,testTag,status:different.length?'different':'probes-match',compressed:!!archive,different,probes:found}};
  }catch(error){
    return {active,projectCli:{status:'unverified',issue:error.code??'unavailable'}};
  }
}
