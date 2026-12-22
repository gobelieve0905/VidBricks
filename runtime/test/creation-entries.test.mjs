import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {fixture} from './creation-case.mjs';
import {createAgentDraft} from '../../src/agent-draft.mjs';

// Exercise the actual selection/whole-project bridge with deterministic input.
async function writeScene(root,{id,doc,settings,prompt},program){
  const task=await createAgentDraft({root,id,doc,prompt,settings,autoSound:false,signal:AbortSignal.timeout(90000)});
  try{
    await task.execute('video_write',{path:'scene.json',content:JSON.stringify({...program,soundtrack:'authored'})});
    return task.snapshot().next.manifest.compositions.find(c=>c.id===id);
  }finally{task.close();}
}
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
    const scene=entry==='external'?nativeScene(id):await writeScene(directory,{...body,prompt:'双点汇合'},program);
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

import {adCases} from './ad-cases.mjs';
import {compileScene} from '../agent-scene.mjs';
import {captureVersion} from '../version-files.mjs';
import {restoreDraft} from '../version-restore.mjs';
import {proposal} from '../src/guard.mjs';
import {listMedia} from '../media-library.mjs';

function fixedAd(spec){
  const objects=[
    {id:'background',kind:'rectangle',size:[640,360],props:{tint:'#162346',radius:0}},
    {id:'art',kind:'image',path:'reference.svg',size:[384,216],pivot:[320,130]},
    {id:'caption',kind:'text',text:spec.english,fontSize:24,size:[560,48],pivot:[320,320],color:'#ffffff'}
  ];
  for(const [i,id] of spec.objects.entries()){
    const ball=id.startsWith('ball-'),x=ball?68+i%8*72:90+i%6*92,y=ball?48+Math.floor(i/8)*56:244;
    const frame=spec.cues[i%3].frame;
    const text={price:'¥89',benefit:'保温',brand:'青柚',cta:'选购',add:'+',save:'收藏',result:'已收藏',wordmark:'双环'}[id];
    const base=text?{kind:'text',text,fontSize:18,color:'#ffffff',size:[78,32]}:
      {kind:'ellipse',size:ball?[20,20]:[34,34],props:{tint:i%3?'#74ddcb':'#ff8bac'}};
    objects.push({id,...base,pivot:[x,y],keys:[{f:0},{f:frame-1,y:-20},{f:frame,y:0},{f:449}]});
  }
  for(const {event,frame} of spec.cues)objects.push({id:'cue-'+event,kind:'audio',path:'hit.wav',from:frame,to:frame+15});
  return {name:spec.id,objects};
}
for(const spec of adCases)test('T8.2 固定分层样本双入口 '+spec.id,async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'vb-ad-entries-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const outputs=[];
  for(const entry of ['app','external']){
    const directory=path.join(root,entry);
    const body=fixture(directory,false),{id}=body;
    fs.writeFileSync(path.join(directory,'public/reference.svg'),spec.reference);
    fs.writeFileSync(path.join(directory,'public/hit.wav'),spec.sound);
    body.settings={...body.settings,seconds:15};
    body.media=listMedia(directory,body.doc.manifest);
    body.newVideo=true;body.prompt='新建 15 秒分层广告，标题为 '+spec.english;
    const program=fixedAd(spec);
    const scene=entry==='app'?await writeScene(directory,body,program):compileScene(program,{...body,brief:body.prompt,files:body.media}).scene;
    const doc=replaceScene(body.doc,id,scene);
    doc.values.positions.art=[4,2];
    const point=await captureVersion(directory,doc);
    const save=async current=>{
      saveJson(path.join(directory,'vidbricks-project.json'),current.manifest);
      saveJson(path.join(directory,'vidbricks-refine.json'),current.values);
      return prepare({directory,id,mode:'export'});
    };
    const before=await save(doc);
    const frames=[209,210,240];
    const images=async snapshot=>{
      const result=[];
      for(const frame of frames)result.push(await still(snapshot,frame));
      return result;
    };
    const original=await images(before);
    let next=doc;
    for(const value of ['第二镜','第二镜 · 仅限本段',spec.id+' · 确认稿']){
      const result=proposal(before.registry,next,id,210,{kind:'range',from:210,to:240,targets:['caption']},
        [{op:'text',id:'caption',value}]);
      next=result.next;
      assert.deepEqual(next.values.positions.art,[4,2]);
      assert.deepEqual(next.manifest.compositions[0].timing,scene.timing);
    }
    for(const {event,frame} of spec.cues){
      const cue=scene.objects.find(row=>row.id==='cue-'+event);
      assert.equal(cue.from,frame);
      assert.ok(cue.audio);
    }
    const snapshot=await save(next),after=await images(snapshot);
    assert.deepEqual(frames.filter((_,i)=>!original[i].equals(after[i])),[210]);
    const png=path.join(root,entry+'.png');
    await deliver(snapshot,png,{frame:210});
    assert.ok(fs.readFileSync(png).equals(after[1]));
    const restored=await restoreDraft(directory,point.id);
    assert.ok((await still(await save(restored.next),210)).equals(original[1]));
    outputs.push({objects:scene.objects,timing:scene.timing,after});
  }
  assert.deepEqual(outputs[0],outputs[1]);
});
