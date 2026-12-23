import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {selectTestTag,stampArchive,labelPackages} from './desktop/test-package.mjs';
import {displayVersion} from '../runtime/build-identity.mjs';

const root=path.resolve(import.meta.dirname,'..');
const {name,version}=JSON.parse(fs.readFileSync(path.join(root,'package.json')));
const args=process.argv.slice(2);
const toolsOnly=args.includes('--tools-only');
if(toolsOnly)args.splice(args.indexOf('--tools-only'),1);
if(args.length&&!(args.length===2&&args[0]==='--tag'))throw Error('用法：npm run package:test -- [--tools-only] [--tag test/<版本>-test-p<序号>.<日期>.<提交>]');
if(!toolsOnly&&!['darwin','win32'].includes(process.platform))throw Error('当前平台请用 --tools-only');
const testTag=selectTestTag(args[1]);
const id=displayVersion({version,testTag});
const base=path.join(root,'qa/test-packages');
const destination=path.join(base,id);
fs.mkdirSync(base,{recursive:true});
if(fs.lstatSync(destination,{throwIfNoEntry:false}))throw Error('已有同名测试包');
const out=fs.mkdtempSync(path.join(base,'.building-'));
try{
  const env={...process.env,VIDBRICKS_PREVIEW:'1',VIDBRICKS_TEST_TAG:testTag,VIDBRICKS_OUTPUT:out};
  const run=(cmd,...args)=>execFileSync(cmd,args,{cwd:root,env,stdio:'inherit'});
  const archive=path.join(out,name+'-'+version+'.tgz');
  if(!toolsOnly&&process.platform==='win32'){
    run('powershell.exe','-NoProfile','-File','windows/build.ps1');
  }else{
    run(process.execPath,process.env.npm_execpath,'pack','--silent','--ignore-scripts','--pack-destination',out);
    stampArchive(archive,testTag);
    if(!toolsOnly)run('bash','macos/build.sh',path.join(out,'VidBricks-'+id+'.app'),archive);
  }
  run(process.execPath,'scripts/package-skill.mjs','--package',archive);
  run(process.execPath,'scripts/package-codex.mjs');
  if(!toolsOnly){
    const resources=process.platform==='win32'?path.join(out,'VidBricks-'+version+'-win-x64'):
      path.join(out,'VidBricks-'+id+'.app/Contents/Resources');
    run(process.execPath,'scripts/desktop/audit.mjs',resources,out,path.join(out,'audit.json'));
  }
  labelPackages(out,testTag);
  fs.renameSync(out,destination);
  console.log(destination);
}catch(error){
  fs.rmSync(out,{recursive:true,force:true,maxRetries:3});
  throw error;
}
