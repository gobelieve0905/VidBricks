import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {copyLegacyFixture} from '../runtime/test/legacy-fixture.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {copyWindowsRuntime,inspect,createFromTemplate} from '../macos/workspace.mjs';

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
    const dir=path.join(source,'@sample','pkg'+i);
    fs.mkdirSync(dir,{recursive:true});
    fs.writeFileSync(path.join(dir,'package.json'),String(i));
  }
  const progress=[];
  await copyWindowsRuntime(source,target,value=>progress.push(value),new AbortController().signal);
  assert.equal(progress.at(-1),100);
  assert.deepEqual(progress,[...progress].sort((a,b)=>a-b));
  assert.ok(fs.statSync(path.join(target,'empty')).isDirectory());
  for(let i=0;i<40;i++) assert.equal(fs.readFileSync(path.join(target,'@sample','pkg'+i,'package.json'),'utf8'),String(i));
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

test('desktop inspection ignores npm scripts, accepts current projects and only offers a copy for legacy projects',t=>{
  const root=fixture(t);
  fs.writeFileSync(path.join(root,'package.json'),JSON.stringify({scripts:{studio:'exit 1'}}));
  assert.throws(()=>inspect(root),/清单/);
  fs.cpSync(new URL('../starter/',import.meta.url),root,{recursive:true,filter:file=>path.basename(file)!=='.vidbricks'});
  const current=inspect(root);
  assert.equal(current.composition,'LayeredScene');
  assert.equal(current.migrate,false);assert.equal(current.install,false);
  assert(!fs.existsSync(path.join(root,'node_modules')));
  const old=path.join(root,'旧版');
  copyLegacyFixture(old);
  assert.equal(inspect(old).migrate,true);
  fs.appendFileSync(path.join(old,'src/index.jsx'),'// custom');
  assert.throws(()=>inspect(old),/入口/);
  const spec=JSON.parse(fs.readFileSync(path.join(root,'vidbricks-project.json'),'utf8'));
  spec.art='../entry.tsx';
  fs.writeFileSync(path.join(root,'vidbricks-project.json'),JSON.stringify(spec));
  assert.throws(()=>inspect(root),/清单/);
});

test('Studio startup needs no AI or MCP modules before inspecting the project',t=>{
  const root=fixture(t);
  fs.mkdirSync(path.join(root,'src'));
  for(const file of ['bin.mjs','src/files.mjs','src/project-size.mjs','src/legacy-identity.mjs','src/state.mjs']) fs.copyFileSync(new URL('../'+file,import.meta.url),path.join(root,file));
  const result=spawnSync(process.execPath,['bin.mjs','studio','--no-open'],{cwd:root,encoding:'utf8'});
  assert.equal(result.status,1);
  assert.match(result.stderr,/缺少 VidBricks 工程清单/);
});

test('独立命令行离线按需还原，校验失败不会发布不完整的依赖',async t=>{
  const {compactRuntime}=await import('../macos/workspace.mjs');
  const root=fixture(t),template=path.join(root,'source'),modules=path.join(template,'node_modules');
  const dest=path.join(root,'project','node_modules'),cli=path.join(dest,'vidbricks');
  fs.mkdirSync(path.join(modules,'vidbricks'),{recursive:true});
  fs.mkdirSync(path.join(modules,'.bin'));
  fs.writeFileSync(path.join(modules,'.bin',process.platform==='win32'?'vidbricks.cmd':'vidbricks'),'shim');
  fs.writeFileSync(path.join(modules,'vidbricks/bin.mjs'),"console.log(process.argv[2])");
  await compactRuntime(template,dest,new AbortController().signal);
  const archive=path.join(cli,'runtime.tar.gz'),bytes=fs.readFileSync(archive);
  const run=()=>spawnSync(process.execPath,[path.join(cli,'bin.mjs'),'ok'],{encoding:'utf8'});
  fs.writeFileSync(archive,bytes.subarray(0,12));
  assert.notEqual(run().status,0);
  assert(!fs.existsSync(path.join(cli,'offline')));
  fs.writeFileSync(archive,bytes);
  assert.equal(run().stdout.trim(),'ok');
  assert(!fs.existsSync(archive));
  assert.equal(run().stdout.trim(),'ok');
  const {checkOfflineCopy}=await import('../scripts/desktop/audit.mjs');
  checkOfflineCopy(modules,path.join(cli,'offline'));
  fs.appendFileSync(path.join(cli,'offline/node_modules/vidbricks/bin.mjs'),'//changed');
  assert.throws(()=>checkOfflineCopy(modules,path.join(cli,'offline')));
});

test('new projects accept even canvas dimensions without changing the template or existing folders',async t=>{
  const root=fixture(t),template=path.join(root,'standard'),file='vidbricks-project.json';
  fs.mkdirSync(template);
  fs.mkdirSync(path.join(template,'vendor'));
  for(const name of ['package.json','package-lock.json','vidbricks-refine.json','README.md'])
    fs.writeFileSync(path.join(template,name),'{}');
  const scene={id:'LayeredScene',width:640,height:360,fps:30,timing:{duration:90,events:[]},objects:[]};
  const original=JSON.stringify({compositions:[scene]});
  fs.writeFileSync(path.join(template,file),original);
  for(const spec of ['640x360','1080x1920','832x1344','128x4096','']){
    const out=path.join(root,spec||'default');
    await createFromTemplate(out,spec,template);
    const [width,height]=(spec||'640x360').split('x').map(Number);
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(out,file))).compositions,[{...scene,width,height}]);
    await assert.rejects(createFromTemplate(out,'1920x1080',template));
    assert.equal(JSON.parse(fs.readFileSync(path.join(out,file))).compositions[0].width,width);
  }
  for(const spec of ['127x720','1080x1921','4100x200','640x','0x0','720.5x1280','720x1280junk']){
    const out=path.join(root,'invalid');
    await assert.rejects(createFromTemplate(out,spec,template),/128/);
    assert(!fs.existsSync(out));
  }
  assert.equal(fs.readFileSync(path.join(template,file),'utf8'),original);
});

test('新工程创建失败会清理本次留下的半成品目录',async t=>{
  const root=fixture(t),out=path.join(root,'半成品'),template=path.join(root,'不完整模板');
  fs.mkdirSync(template);
  fs.writeFileSync(path.join(template,'package.json'),'{}');
  await assert.rejects(createFromTemplate(out,'',template));
  assert.equal(fs.existsSync(out),false);
});
