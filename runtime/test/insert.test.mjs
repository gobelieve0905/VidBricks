import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {Readable} from 'node:stream';
import {importMedia,listMedia} from '../media-library.mjs';
import {addLayer} from '../src/insert.mjs';
import {openProject,saveProject} from '../src/project.mjs';
import {schema} from '../src/schema.mjs';
import {readProjectManifest} from '../../src/content-project.mjs';
import {editProject} from '../src/edit.mjs';
import {layerGraph,duplicateLayers} from '../../src/layers.mjs';

function fixture(t) {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'项目素材 '));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  for(const name of ['remotion-agent-project.json','remotion-agent-refine.json','public'])
    fs.cpSync(new URL('../'+name,import.meta.url),path.join(root,name),{recursive:true});
  const registry=schema(readProjectManifest(root));
  const {manifest,values,revision}=openProject(root,registry);
  return {root,registry,manifest,values,revision,id:manifest.compositions[0].id};
}
test('concurrent imports keep every file and reject path escapes, reserved names, empty or linked inputs',async t=>{
  const {root,manifest}=fixture(t);
  const insert=(name,content)=>importMedia(root,manifest,name,Readable.from(content));
  const [a,b]=await Promise.all([insert('晨光.png','a'),insert('晨光.png','b')]);
  assert.notEqual(a.path,b.path);
  assert.equal(fs.readFileSync(path.join(root,'public',a.path),'utf8'),'a');
  for(const name of ['../x.wav','a/b.wav','con.mp4','video.exe',' .jpg','a|b.png'])
    await assert.rejects(insert(name,'wrong'));
  await assert.rejects(insert('a.png',''),/空文件/);
  assert.equal(listMedia(root,manifest).length,4);
  assert.deepEqual(readProjectManifest(root),manifest);
  assert.deepEqual(fs.readdirSync(path.join(root,'public/Media')).sort(),['晨光 (2).png','晨光.png']);
});
test('add, rename, move, retime, duplicate and delete instances without touching media or a sibling',t=>{
  const {root,registry,manifest,values,revision,id}=fixture(t);
  const file={kind:'image',name:'夜色',path:'artwork/night.svg'};
  const a=addLayer({manifest,values},id,{kind:'image',file,frame:15});
  const b=addLayer(a.doc,id,{kind:'image',file,frame:20,pivot:[120,60]});
  const c=addLayer(b.doc,id,{kind:'text',frame:21});
  const original=JSON.stringify(manifest.compositions[0].objects);
  const scene=c.doc.manifest.compositions[0];
  const changed=editProject(registry,c.doc.manifest,values,id,23,[
    {op:'move',id:a.id,value:[11,4]},{op:'scale',id:a.id,value:120},
    {op:'layer',id:a.id,value:{name:'改名',out:62}},{op:'text',id:c.id,value:'价格'}]);
  const duplicate=duplicateLayers(scene,changed.values,[c.id]);
  const deleted=editProject(registry,c.doc.manifest,duplicate.values,id,24,[
    {op:'arrange',id:a.id,value:{ids:[a.id],action:'delete'}}]);
  const data={manifest:c.doc.manifest,values:deleted.values,expected:manifest,revision};
  saveProject(root,registry,data);
  const saved=openProject(root,registry);
  const graph=layerGraph(saved.manifest.compositions[0],saved.values);
  assert(graph.nodes.get(a.id).removed);
  assert.deepEqual(graph.nodes.get(b.id).pivot,[120,60]);
  assert.equal(graph.nodes.get(b.id).cutIn,20);
  assert.equal(saved.values.scales[b.id],undefined);
  assert.equal(saved.values.content[duplicate.ids[0]].text,'价格');
  assert.equal(JSON.stringify(saved.manifest.compositions[0].objects.slice(0,10)),original);
  assert.equal(listMedia(root,saved.manifest).length,2);
  assert.throws(()=>saveProject(root,registry,{...data,revision:saved.revision}),/清单已被其他窗口/);
});
