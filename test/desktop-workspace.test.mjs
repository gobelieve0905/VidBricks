import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {copyWindowsRuntime,inspect} from '../macos/workspace.mjs';

function fixture(t){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'工程库 test '));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  return root;
}

test('parallel Windows bootstrap preserves independent project files, shims and empty directories',async t=>{
  const root=fixture(t),source=path.join(root,'standard'),target=path.join(root,'node_modules');
  fs.mkdirSync(path.join(source,'.bin'),{recursive:true});
  fs.writeFileSync(path.join(source,'.bin','studio.cmd'),'run');
  fs.mkdirSync(path.join(source,'empty'));
  for(let i=0;i<40;i++){
    const dir=path.join(source,'@remotion','pkg'+i);
    fs.mkdirSync(dir,{recursive:true});
    fs.writeFileSync(path.join(dir,'package.json'),String(i));
  }
  const progress=[];
  await copyWindowsRuntime(source,target,value=>progress.push(value),new AbortController().signal);
  assert.equal(progress.at(-1),100);
  assert.deepEqual(progress,[...progress].sort((a,b)=>a-b));
  assert.ok(fs.statSync(path.join(target,'empty')).isDirectory());
  for(let i=0;i<40;i++) assert.equal(fs.readFileSync(path.join(target,'@remotion','pkg'+i,'package.json'),'utf8'),String(i));
  fs.writeFileSync(path.join(target,'.bin','studio.cmd'),'edited');
  assert.equal(fs.readFileSync(path.join(source,'.bin','studio.cmd'),'utf8'),'run');
  await assert.rejects(copyWindowsRuntime(source,target,()=>{},new AbortController().signal),{code:'EEXIST'});
});

test('cancel during dependency copying drains writers before staging cleanup',async t=>{
  const root=fixture(t),source=path.join(root,'source'),target=path.join(root,'temp');
  fs.mkdirSync(source);
  for(let i=0;i<60;i++) fs.writeFileSync(path.join(source,String(i)),'file');
  const controller=new AbortController();
  await assert.rejects(copyWindowsRuntime(source,target,()=>controller.abort(),controller.signal),{name:'AbortError'});
  assert.ok(fs.readdirSync(target).length<60);
  fs.rmSync(target,{recursive:true});
  assert.ok(!fs.existsSync(path.join(root,'node_modules')));
});

test('desktop entry selection accepts only local scripts and rechecks dependencies',t=>{
  const root=fixture(t);
  const deps={remotion:'4','@remotion/cli':'4',react:'19','react-dom':'19'};
  fs.writeFileSync(path.join(root,'package.json'),JSON.stringify({dependencies:deps}));
  fs.writeFileSync(path.join(root,'入口 文件.tsx'),'');
  assert.equal(inspect(root).pick,true);
  assert.equal(inspect(root,'../entry.tsx').pick,true);
  assert.equal(inspect(root,'入口 文件.tsx').install,true);
  for(const dep of Object.keys(deps)){
    const dir=path.join(root,'node_modules',dep);
    fs.mkdirSync(dir,{recursive:true});
    fs.writeFileSync(path.join(dir,'package.json'),'{}');
  }
  assert.equal(inspect(root,'入口 文件.tsx').install,false);
});

test('Studio startup needs no AI or MCP modules before inspecting the project',t=>{
  const root=fixture(t);
  fs.mkdirSync(path.join(root,'src'));
  for(const file of ['bin.mjs','src/files.mjs','src/state.mjs']) fs.copyFileSync(new URL('../'+file,import.meta.url),path.join(root,file));
  const result=spawnSync(process.execPath,['bin.mjs','studio','--no-open'],{cwd:root,encoding:'utf8'});
  assert.equal(result.status,1);
  assert.match(result.stderr,/当前项目未安装 @remotion\/cli/);
});
