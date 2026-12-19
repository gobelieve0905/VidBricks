import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {fixture} from './creation-case.mjs';
import {studioAgent} from '../studio-agent.mjs';
import {replaceScene} from '../src/story.mjs';
import {editLayers} from '../../src/layers.mjs';
import {saveJson} from '../../src/files.mjs';
import {prepare,still} from '../host.mjs';
import {deliver} from '../delivery.mjs';

// Hand-authored native project, independent of the App's scene compiler.
function nativeScene(id){
  const key=(f,x,y=0)=>({f,x,y,scale:100,opacity:100,ease:'linear'});
  const dot=(id,x,from,to,size,keys)=>({id,name:id,component:'Shape',from,to,pivot:[x,180],
    scalable:true,props:{tint:'#F47D46',radius:50},size:[size,size],keys});
  return {id,layerVersion:1,animationVersion:1,layerEntry:'src/Stage.tsx',width:640,height:360,fps:30,
    timing:{duration:90,events:[{id:'join',name:'join',type:'hit',base:30,min:30,max:30,
      sources:['left','right'],result:'joined',targets:[]}]},
    objects:[dot('left',100,0,30,32,[key(0,0),key(29,220)]),
      dot('right',540,0,30,32,[key(0,0),key(29,-220)]),dot('joined',320,30,90,48,[key(30,0,-2)])],
    shots:[{name:'双点汇合',from:0,to:90}],trackIds:['left','right','joined']};
}

test('双点汇合在 App 隔离候选与外部原生工程中轨道、精修及导出一致',async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'vb-entries-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const guide=fs.readFileSync(new URL('../../docs/ai-creation-v1.md',import.meta.url),'utf8');
  const program=JSON.parse(guide.match(/```json\s*(\{\s*"name": "双点汇合"[\s\S]*?\})\s*```/)[1]);
  const snapshots=[];
  for(const entry of ['app','external']){
    const directory=path.join(root,entry);
    const body=fixture(directory,false),{id}=body;
    const scene=entry==='external'?nativeScene(id):(await studioAgent({
      directory,state:{job:body.doc,registry:new Map()},signal:AbortSignal.timeout(30000),
      invoke:async({studio})=>JSON.stringify(studio?program:{pass:true})
    },{...body,prompt:'双点汇合'},body.media,{})).scene;
    const doc=replaceScene(body.doc,id,scene);
    const values=editLayers(scene,doc.values,{left:{props:{tint:'#1469cd'}}});
    saveJson(path.join(directory,'vidbricks-project.json'),doc.manifest);
    saveJson(path.join(directory,'vidbricks-refine.json'),values);
    assert.equal(fs.existsSync(path.join(directory,'scene.json')),false);
    snapshots.push(await prepare({directory,id,mode:'export'}));
  }
  const [app,external]=snapshots;
  const scene=s=>s.job.manifest.compositions[0];
  for(const k of ['objects','trackIds','timing'])assert.deepEqual(scene(app)[k],scene(external)[k]);
  const video=path.join(root,"joined.mp4");
  await deliver(external,video);
  assert.equal(fs.readFileSync(video).toString("ascii",4,8),"ftyp");
  for(const frame of [0,15,29,30,31,89]){
    const a=await still(app,frame),b=await still(external,frame);
    assert.ok(a.equals(b),'帧 '+frame);
    if(frame===30){
      const file=path.join(root,'joined.png');
      await deliver(external,file,{frame});
      assert.ok(fs.readFileSync(file).equals(a));
    }
  }
});
