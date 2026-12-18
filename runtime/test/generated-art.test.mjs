import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {attachDrawings,rememberArt,persistArt,retainArt,stagedArt,drawingPath} from '../generated-art.mjs';

const manifest={entry:'src/index.tsx',runtimeVersion:1,componentVersions:{},
  compositions:[{id:'Scene',objects:[{component:'Globe'}]}]};
const program={components:[{name:'Globe'}]};
const files={'drawings/art.tsx':'export default {Globe:()=>null};'};
const state={job:{manifest}};
test('Agent 组件不能覆盖手绘源码、宿主入口或另一个合成使用的组件',()=>{
  for(const name of ['src/art.tsx','drawings/index.tsx','drawings/INDEX.tsx','drawings/../config.ts','drawings/x.ts.exe'])
    assert.equal(drawingPath(name),false);
  const base={...manifest,art:'src/art.tsx',components:[{name:'Globe'}]};
  assert.throws(()=>attachDrawings('.', {manifest:base},program,files,'Scene'),/不能覆盖/);
  const {next}=attachDrawings('.',{manifest},program,files,'Scene');
  assert.deepEqual(manifest.componentVersions,{});
  next.manifest.compositions=[...manifest.compositions,{id:'Other',objects:[{component:'Globe'}]}];
  assert.throws(()=>attachDrawings('.',next,program,files,'Scene'),/不能覆盖/);
});

test('未验收的版本无法保存，失败仅回滚本次新增文件，多个编辑器共用的草稿可重试',t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'vb-art-'));
  t.after(()=>fs.rmSync(root,{force:true,recursive:true}));
  const close=retainArt(root),finish=retainArt(root);
  const {next,sources}=attachDrawings(root,{manifest},program,files,'Scene');
  const entry=path.join(root,next.manifest.art),source=path.join(path.dirname(entry),'art.tsx');
  assert.throws(()=>persistArt(root,state,next.manifest,()=>{}),/草稿组件版本/);
  rememberArt(root,next.manifest,sources);
  close();
  assert.throws(()=>persistArt(root,state,next.manifest,()=>{throw Error('版本冲突');}),/版本冲突/);
  assert(!fs.existsSync(entry)&&!fs.existsSync(source));
  fs.writeFileSync(entry,'manual');
  assert.throws(()=>persistArt(root,state,next.manifest,()=>{}),/组件文件已变化/);
  assert.equal(fs.readFileSync(entry,'utf8'),'manual');
  assert(!fs.existsSync(source));
  fs.unlinkSync(entry);
  persistArt(root,state,next.manifest,registry=>assert(registry.has('Globe')));
  finish();
  assert(!stagedArt(root,next.manifest));
  assert.equal(fs.readFileSync(source,'utf8'),files['drawings/art.tsx']);
});
