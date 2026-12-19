import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fixture} from './creation-case.mjs';
import {compileScene} from '../agent-scene.mjs';
import {replaceScene} from '../src/story.mjs';
import {prepare} from '../host.mjs';
import {saveJson} from '../../src/files.mjs';
import {saveProject} from '../src/project.mjs';
import {deliver} from '../delivery.mjs';
import {BatchQueue} from '../batch.mjs';
import {addEdition} from '../src/editions.mjs';

function setup(t){
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'vb-formal-'));
  t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
  const body=fixture(directory,false);
  const compile=(p,extra={})=>compileScene(p,{...body,files:body.media,brief:'',...extra}).scene;
  const text={id:'caption',kind:'text',text:'不要在门口占位',size:[300,90]};
  return {directory,body,compile,text};
}

test('R3.6 展开后检查有效文本和必需素材，隔离原型不能导出',async t=>{
  const {compile,directory,text,body}=setup(t);
  const bad={...text,content:{text:'临时占位'}};
  assert.throws(()=>compile({objects:[bad]}),/占位/);
  assert.throws(()=>compile({objects:[{...text,text:'临时占位'}]}),/占位/);
  assert.throws(()=>compile({parts:{badge:[text]},objects:[{id:'badge',part:'badge',overrides:{caption:{content:bad.content}}}]}),/占位/);
  assert.throws(()=>compile({objects:[text]},{files:[{...body.media[0],required:true}]}),/指定素材/);
  const scene=compile({prototypeOnly:true,objects:[bad]},{intent:{user:{previewOnly:true}}});
  const doc=replaceScene(body.doc,body.id,scene);
  saveJson(path.join(directory,'vidbricks-project.json'),doc.manifest);
  saveJson(path.join(directory,'vidbricks-refine.json'),doc.values);
  const preview=await prepare({directory,id:body.id});
  await assert.rejects(deliver({...preview,job:{...preview.job,mode:'export'}},path.join(directory,'out.png'),{frame:0}),/原型/);
  assert(!fs.existsSync(path.join(directory,'out.png')));
});

test('R3.6 旧版可打开，修复后可保存，精修和语言版本在正式输出前拦截',async t=>{
  const {compile,directory,text,body}=setup(t),{id}=body;
  const scene=compile({objects:[text]});
  const doc=replaceScene(body.doc,id,scene);
  const values={...doc.values,content:{caption:{text:'待替换'}}};
  saveJson(path.join(directory,'vidbricks-project.json'),doc.manifest);
  saveJson(path.join(directory,'vidbricks-refine.json'),values);
  const snapshot=await prepare({directory,id});
  const save=d=>saveProject(directory,snapshot.registry,{...d,revision:snapshot.job.revision,expected:doc.manifest});
  assert.throws(()=>save({...doc,values}),/占位/);
  const locale=addEdition(doc,id,'locale','英译',{translations:{caption:{text:'placeholder'}}});
  assert.throws(()=>save(locale.doc),/占位/);
  let calls=0;
  const queue=new BatchQueue(directory,async()=>{calls++;});
  queue.start({version:1,snapshots:new Map([[id,snapshot]])},{id,choices:[{}]});
  await queue.worker;
  assert.equal(calls,0);
  assert.match(queue.status().jobs[0].error,/占位/);
  save(doc);
  const repaired=await prepare({directory,id});
  assert.equal(repaired.job.manifest.compositions[0].objects[0].content.text,text.text);
});
