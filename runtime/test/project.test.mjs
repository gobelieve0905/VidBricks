import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {openProject,saveProject} from '../src/project.mjs';
import {editProject} from '../src/edit.mjs';
import {loadArt,starter,spec,base} from './build.mjs';
import {tileB,tint,title,shared} from './fixtures.mjs';

const {default:registry} = await loadArt();
const [scene] = spec.compositions;
const plan = 'remotion-agent-project.json', refine = 'remotion-agent-refine.json';
function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(),'组件验证 '));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  for (const name of [plan,refine,'public']) fs.cpSync(path.join(starter,name),path.join(root,name),{recursive:true});
  return root;
}

test('save/reopen preserves only the selected edits and refuses stale writes or invalid saved versions',t=>{
  const root = fixture(t);
  const {revision,values} = openProject(root,registry);
  const edited = editProject(registry,spec,values,scene.id,18,[tint('#ff5533'),title,shared('#224466')]);
  saveProject(root,registry,{revision,values:edited.values});
  assert.throws(()=>saveProject(root,registry,{revision,values}),/其他窗口/);
  const saved = openProject(root,registry);
  assert.deepEqual(saved.values,edited.values);
  assert.deepEqual(Object.keys(saved.values).sort(),['content','landings','layers','positions','scales','timing']);
  assert.deepEqual(saved.values.layers[scene.id].edits,{[tileB]:{props:{tint:'#ff5533'}}});
  fs.writeFileSync(path.join(root,plan),JSON.stringify({...spec,componentVersions:{Tile:99}}));
  assert.throws(()=>openProject(root,registry),/Tile.*版本/);
  assert.throws(()=>saveProject(root,registry,{revision:saved.revision,values:base}),/Tile.*版本/);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(root,refine))),edited.values);
});

test('missing option file blocks opening and saving, even when the default asset is present',t=>{
  const root = fixture(t);
  const {revision} = openProject(root,registry);
  fs.unlinkSync(path.join(root,'public/artwork/night.svg'));
  assert.throws(()=>openProject(root,registry),/night.svg/);
  assert.throws(()=>saveProject(root,registry,{revision,values:base}),/night.svg/);
});

test('read-only slots and invalid saved content cannot bypass the contract',t=>{
  const root = fixture(t);
  const restricted = new Map(registry);
  const entry = registry.get('Title');
  restricted.set('Title',{...entry,content:{...entry.content,text:{...entry.content.text,editable:false}}});
  const current = openProject(root,restricted);
  assert.deepEqual(current.scenes.get(scene.id).describe(title.id).controls.map(c=>c.key),['color']);
  assert.throws(()=>editProject(restricted,spec,base,scene.id,18,[tint('#ff5533'),title]),/未开放内容/);
  assert.throws(()=>saveProject(root,restricted,{revision:current.revision,values:{
    ...base,content:{[title.id]:{text:'不可修改'}}}}),/未开放内容/);
  assert.deepEqual(openProject(root,restricted).values,base);
  fs.writeFileSync(path.join(root,refine),JSON.stringify({...base,content:{'scene:artwork':{asset:'other.svg'}}}));
  assert.throws(()=>openProject(root,registry),/内容参数无效/);
});
