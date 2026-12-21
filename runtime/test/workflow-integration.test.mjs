import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {fixture,revisionCase} from './creation-case.mjs';
import {compileScene} from '../agent-scene.mjs';
import {replaceScene} from '../src/story.mjs';
import {layerGraph} from '../../src/layers.mjs';
import {templates} from '../src/effects.mjs';
import {groupNotes,reviewGroups} from '../src/note-review.mjs';
import {noteDigest} from '../src/notes.mjs';
import {inCopy} from '../trial.mjs';
import {prepare,still} from '../host.mjs';
import {captureVersion,withVersion} from '../version-files.mjs';
import {restoreDraft} from '../version-restore.mjs';
import {retainArt} from '../generated-art.mjs';
import {saveJson} from '../../src/files.mjs';
import {startEditor} from '../editor.mjs';

function setup(t){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'vb-workflow-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  return root;
}
async function adjust(current,id,property,value,limit){
  const scene=current.manifest.compositions[0],values=current.values,graph=layerGraph(scene,values);
  const baseline=await noteDigest(current);
  const n={id:'first',number:1,composition:scene.id,edition:'||',baseline,width:scene.width,height:scene.height,
    fps:scene.fps,from:60,to:72,box:[270,130,100,100],targets:[id],property,message:value,limit,status:'open'};
  const groups=groupNotes([n],{scene,values,edition:n.edition,baseline,graph});
  const result=await reviewGroups(groups,{current,composition:scene.id},false,()=>assert.fail('本地参数无需调用模型'));
  assert.equal(result.results[0].diff[0].complete,true);
  return result.next;
}
const images=(root,doc,frames)=>inCopy(root,doc,async directory=>{
  const shot=await prepare({directory});
  const list=[];
  for(const frame of frames)list.push(await still(shot,frame));
  return list;
});
test('E1 四球融合后框选半径，限改 [60,72) 与仅定位',async t=>{
  const root=setup(t),body=fixture(root,false),p=revisionCase('four');
  p.objects.push({id:'title',kind:'text',text:'合并',size:[140,50],pivot:[150,50]});
  const scene=compileScene(p,{...body,brief:'',files:body.media}).scene;
  scene.objects.find(n=>n.id==='merged').effects=[templates[1]];
  const doc=replaceScene(body.doc,body.id,scene);
  const next=await adjust(doc,'merged','radius','200%',true);
  const after=next.manifest.compositions[0];
  assert.equal(after.timing.events[0].sources.length,4);
  assert.deepEqual(after.timing,scene.timing);
  assert.deepEqual(after.objects,scene.objects);
  const frames=[59,60,71,72];
  const a=await images(root,doc,frames),b=await images(root,next,frames);
  assert.deepEqual(frames.filter((_,i)=>!a[i].equals(b[i])),[60,71]);
  const all=await adjust(doc,'merged','radius','200%',false);
  assert.ok(!(await images(root,all,[72]))[0].equals(a[3]));
});
test('E2 杯口蒸汽、换包装和手调价格，历史取回原包装',async t=>{
  const root=setup(t),body=fixture(root,false);
  const p={objects:[{id:'package',kind:'image',path:'gel-0.svg',size:[130,180]},
    {id:'steam',kind:'ellipse',size:[60,70],pivot:[320,85]},
    {id:'price',kind:'text',text:'69',size:[120,80],fontSize:40}]};
  const scene=compileScene(p,{...body,brief:'',files:body.media}).scene;
  scene.objects.find(n=>n.id==='steam').effects=[templates.find(f=>f.type==='steam')];
  const doc=replaceScene(body.doc,body.id,scene);
  doc.values.positions.price=[12,13];
  const point=await captureVersion(root,doc);
  const [before]=await images(root,doc,[62]);
  const next=await adjust(doc,'steam','density','50%',false);
  const file=path.join(root,'public/gel-0.svg');
  fs.copyFileSync(path.join(root,'public/gel-1.svg'),file);
  assert.deepEqual(next.values.positions.price,[12,13]);
  assert.deepEqual(next.manifest.compositions[0].objects,scene.objects);
  assert.ok(!(await images(root,next,[62]))[0].equals(before));
  t.after(retainArt(root));
  const restored=await restoreDraft(root,point.id);
  assert.ok((await images(root,restored.next,[62]))[0].equals(before));
});

import {notes} from '../notes.mjs';
import {assistant} from '../../test/legacy/runtime/assistant.mjs';
import {deliver} from '../delivery.mjs';
import {editLayers} from '../../src/layers.mjs';

test('E3 相同字段冲突无部分写入，单独处理其他意见',async t=>{
  const root=setup(t),body=fixture(root,false);
  const scene=compileScene(revisionCase('four'),{...body,brief:'',files:body.media}).scene;
  scene.objects.find(n=>n.id==='merged').effects=[templates[1]];
  const current=replaceScene(body.doc,body.id,scene),baseline=await noteDigest(current);
  const opts={scene,baseline,edition:'||',graph:layerGraph(scene,current.values),values:current.values};
  const n={id:'a',number:1,status:'open',composition:scene.id,edition:'||',width:640,height:360,fps:30,baseline,targets:['gel-23'],property:'color',from:0,to:90,message:'red'};
  assert.throws(()=>groupNotes([n,{...n,id:'b',message:'blue'}],opts),/重叠/);
  assert.equal(await noteDigest(current),baseline);
  assert.notEqual(await noteDigest(await adjust(current,'merged','radius','150%',true)),baseline);
});
test('E4 候选批注保留，另一窗口修改源码和素材后旧修订不能采用',async t=>{
  const root=setup(t);
  fs.cpSync(new URL('../../starter/',import.meta.url),root,{recursive:true});
  const editor=await startEditor({directory:root,hotfixes:{current:()=>undefined}});
  t.after(()=>editor.close());
  const job=await (await fetch(editor.url+'/job')).json();
  const doc={manifest:job.manifest,values:job.values};
  const baseline=await noteDigest(doc);
  const point=await captureVersion(root,doc);
  const candidate=await noteDigest({...doc,values:{...job.values,positions:{'scene:title':[1,2]}}});
  notes(root,{action:'create',sequence:0,note:{composition:job.scene.id,edition:'||',sourceVersion:job.version,
    baseline,candidate,width:640,height:360,fps:30,targets:['scene:title'],from:2,to:3,limit:false,message:'换颜色',status:'open'}});
  const file=path.join(root,'public/artwork/sunrise.svg'),old=fs.readFileSync(file);
  fs.copyFileSync(path.join(root,'public/artwork/night.svg'),file);
  fs.appendFileSync(path.join(root,job.manifest.art),'\n// external edit');
  const response=await fetch(editor.url+'/save',{method:'POST',headers:{Origin:editor.url,'Content-Type':'application/json'},body:JSON.stringify(job)});
  assert.equal(response.status,409);
  assert.equal(notes(root,{action:'list'}).items[0].candidate,candidate);
  assert.ok(!fs.readFileSync(file).equals(old));
  await withVersion(root,point.id,folder=>assert.ok(fs.readFileSync(path.join(folder,'public/artwork/sunrise.svg')).equals(old)));
});
test('E5–E6 模拟服务离线，手写工程编辑、保存、重开与导出保持一致',async t=>{
  const root=setup(t);
  fs.cpSync(new URL('../../starter/',import.meta.url),root,{recursive:true});
  const state=await prepare({directory:root});
  const {manifest,values}=state.job,scene=manifest.compositions[0];
  let attempted=0;
  await assert.rejects(assistant({directory:root,state,signal:AbortSignal.timeout(5000),invoke:async()=>{attempted++;throw Error('offline');}},
    {action:'refine',id:scene.id,doc:{manifest,values},scope:{kind:'selection',ids:['scene:title']},prompt:'修改标题'}),/offline/);
  assert.equal(attempted,1);
  const edited=editLayers(scene,values,{'scene:title':{opacity:75}});
  const [preview]=await images(root,{manifest,values:edited},[30]);
  saveJson(path.join(root,'vidbricks-refine.json'),edited);
  const reopened=await prepare({directory:root,mode:'export'});
  const png=path.join(root,'sample.png');
  await deliver(reopened,png,{frame:30});
  assert.ok(preview.equals(fs.readFileSync(png)));
});

test('T7.6 本地精修拒绝歧义、曲线和越界百分比',async t=>{
  const root=setup(t),body=fixture(root,false);
  const scene=compileScene(revisionCase('four'),{...body,brief:'',files:body.media}).scene;
  const object=scene.objects.find(n=>n.id==='merged');
  const steam=templates.find(f=>f.type==='steam');
  const run=value=>adjust(replaceScene(body.doc,body.id,scene),'merged','density',value,true);
  object.effects=[steam];
  await run('150%');
  await assert.rejects(run('301%'),/范围/);
  object.effects=[steam,steam];
  await assert.rejects(run('150%'),/多个实例/);
  object.effects=[{...steam,detail:{key:'density',value:100,keys:[{at:1,value:125}]}}];
  await assert.rejects(run('150%'),/关键帧/);
});

test('T7.7 五选二，第二组失败或取消不关联任何意见',async t=>{
  const root=setup(t);
  fs.cpSync(new URL('../../starter/',import.meta.url),root,{recursive:true});
  const {job}=await prepare({directory:root});
  const current={manifest:job.manifest,values:job.values};
  const scene=current.manifest.compositions[0],baseline=await noteDigest(current);
  const context={scene,baseline,edition:'||',values:current.values,graph:layerGraph(scene,current.values)};
  for(let i=0;i<5;i++)notes(root,{action:'create',sequence:i,note:{
    composition:scene.id,edition:'||',width:scene.width,height:scene.height,fps:scene.fps,baseline,
    targets:[i===3?'scene:artwork':'scene:title'],from:0,to:1,limit:false,message:'意见'+(i+1),status:'open'
  }});
  const before=notes(root,{action:'list'});
  const groups=groupNotes([before.items[1],before.items[3]],context);
  for(const reason of ['取消','模拟失败']){
    const sent=[];
    await assert.rejects(reviewGroups(groups,{current,composition:scene.id},false,async body=>{
      sent.push(...JSON.parse(body.prompt).map(n=>n.number));
      if(sent.length===2)throw Error(reason);
      return {next:{...current,values:{...current.values,content:{'scene:title':{text:'第一组'}}}}};
    }),new RegExp(reason));
    assert.deepEqual(sent,[2,4]);
    assert.deepEqual(notes(root,{action:'list'}),before);
    assert.equal(await noteDigest(current),baseline);
  }
});

test('素材检查与上传可任意顺序完成，中途取消不会留下临时文件',async t=>{
  const directory=setup(t);
  fs.cpSync(new URL('../../starter/',import.meta.url),directory,{recursive:true});
  const editor=await startEditor({directory,hotfixes:{current:()=>undefined}});
  t.after(()=>editor.close());
  const {version}=await (await fetch(editor.url+'/job')).json();
  const dir=path.join(directory,'public','Media');
  const waitFor=async predicate=>{
    for(let i=0;i<200;i++){
      if(fs.existsSync(dir)&&predicate(fs.readdirSync(dir)))return;
      await new Promise(resolve=>setTimeout(resolve,10));
    }
    assert.fail('素材暂存状态不符合预期');
  };
  for(const order of ['abort','first','last']){
    const headers={Origin:editor.url,'X-Import-Check':crypto.randomUUID()};
    const controller=new AbortController();
    const approve=async()=>assert((await fetch(editor.url+'/import/checked',{method:'POST',headers})).ok);
    if(order==='first')await approve();
    const upload=fetch(editor.url+'/import',{method:'POST',headers:{...headers,'Content-Type':'application/octet-stream',
      'X-VidBricks-Version':version,'X-Name':order+'.wav'},body:Buffer.from(order),signal:controller.signal});
    if(order!=='first'){
      await waitFor(files=>files.some(f=>f.endsWith('.part')));
      assert(!fs.existsSync(path.join(dir,order+'.wav')));
    }
    if(order==='abort'){
      controller.abort();
      await assert.rejects(upload,{name:'AbortError'});
      await waitFor(files=>!files.length);
    }else{
      if(order==='last')await approve();
      assert.equal((await (await upload).json()).name,order+'.wav');
    }
  }
});
