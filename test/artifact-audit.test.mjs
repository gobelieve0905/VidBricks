import {legacyEngine} from '../src/legacy-identity.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {test} from 'node:test';
import {installerFiles} from '../scripts/desktop/windows-files.mjs';
import {verifyInstalled} from '../scripts/desktop/installed-windows.mjs';
import {checkManifest,examine} from '../scripts/desktop/audit.mjs';

test('delivery audit distinguishes the CLI name from an engine dependency or npm alias',t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'packed-'));
  t.after(()=>fs.rmSync(dir,{force:true,recursive:true}));
  const put=(name,value)=>fs.writeFileSync(path.join(dir,name),value);
  const manifest=record=>put('package.json',JSON.stringify(record));
  manifest({name:'vidbricks',bin:{vidbricks:'./bin.mjs'}});
  put('bin.mjs',"import {layerGraph} from 'vidbricks/layers';");
  assert.equal(examine(dir,'test').manifests,1);
  manifest({devDependencies:{renamed:'npm:'+legacyEngine+'@4.0.0'}});
  assert.throws(()=>examine(dir,'test'),/renamed/);
  manifest({optionalDependencies:{['@' + legacyEngine + '/player']:'*'}});
  assert.throws(()=>examine(dir,'test'),/player/);
  manifest({overrides:{library:{[legacyEngine+'@^4']:'4.0.1'}}});
  assert.throws(()=>examine(dir,'test'),new RegExp(legacyEngine+'@'));
  manifest({resolutions:{['**/@' + legacyEngine + '/player']:'4.0.1'}});
  assert.throws(()=>examine(dir,'test'),/player/);
  manifest({});
  put('package-lock.json',JSON.stringify({packages:{['node_modules/@' + legacyEngine + '/compositor-win32-x64-msvc']:{optional:true}}}));
  assert.throws(()=>examine(dir,'test'),/compositor/);
  put('package-lock.json','{}');
  put('bin.mjs',"await import('"+legacyEngine+"');");
  assert.throws(()=>examine(dir,'test'),/bin.mjs/);
  put('bin.mjs','');
  fs.mkdirSync(path.join(dir,'docs/vidbricks.local'),{recursive:true});
  assert.throws(()=>examine(dir,'test'),/vidbricks\.local/);
});

test('published runtime, scaffold and lockfiles start with the independent editor',()=>{
  const root=path.resolve(import.meta.dirname,'..');
  for(const file of ['package.json','package-lock.json','starter/dependency-lock.json',
    'runtime/package.json','runtime/package-lock.json','scripts/render/package.json','scripts/render/package-lock.json']){
    checkManifest(path.join(root,file));
  }
  const plan=JSON.parse(fs.readFileSync(path.join(root,'starter/vidbricks-project.json')));
  assert.equal(plan.runtimeVersion,1);
  assert(plan.compositions.every(c=>c.layerEntry==='src/Stage.tsx'));
  for(const name of ['src','runtime/src','starter','plugins']){
    assert(examine(path.join(root,name),name).checkedText>0);
  }
});

test('Windows installer preserves hidden plugins, CLI launchers and empty folders',t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'install-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true,maxRetries:3}));
  const app=path.join(root,'解压 测试'),dest=path.join(root,'安装 测试'),file=path.join(root,'windows-files.iss');
  for(const name of ['agent/.agents/plugins/marketplace.json','agent/.mcp.json','standard/node_modules/.bin/vidbricks.cmd','VidBricks.exe']) {
    const target=path.join(app,name);
    fs.mkdirSync(path.dirname(target),{recursive:true});
    fs.writeFileSync(target,'test');
  }
  fs.mkdirSync(path.join(app,'empty'));
  installerFiles(app,file);
  const plan=fs.readFileSync(file,'utf8');
  assert(plan.startsWith('\uFEFF'));
  assert.equal(plan.slice(1).match(/^Source:/gm)?.length,4);
  for(const name of ['agent\\.agents\\plugins\\marketplace.json','agent\\.mcp.json','standard\\node_modules\\.bin\\vidbricks.cmd'])
    assert(plan.includes('Source: "{#SOURCE}\\'+name+'"'),name);
  assert(plan.includes('Name: "{app}\\empty"'));
  assert.throws(()=>installerFiles(app,file),/EEXIST/);
  fs.cpSync(app,dest,{recursive:true});
  fs.writeFileSync(path.join(dest,'unins000.exe'),'setup');
  assert.equal(verifyInstalled(app,dest).files,4);
  fs.rmdirSync(path.join(dest,'empty'));
  assert.throws(()=>verifyInstalled(app,dest),/Installed folder differs/);
  fs.mkdirSync(path.join(dest,'empty'));
  fs.writeFileSync(path.join(dest,'agent/.mcp.json'),'bad!');
  assert.throws(()=>verifyInstalled(app,dest),/\.mcp\.json/);
  fs.unlinkSync(path.join(dest,'agent/.mcp.json'));
  assert.throws(()=>verifyInstalled(app,dest),/Installed folder differs/);
  fs.writeFileSync(path.join(app,'{app}.txt'),'');
  assert.throws(()=>installerFiles(app,file),/安装文件名/);
});
