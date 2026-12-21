import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {PNG} from 'pngjs';
import {creationLoop} from '../../test/legacy/creation-loop.mjs';
import {saveJson} from '../../src/files.mjs';
import {fixture} from './creation-case.mjs';
import {checkWorkspace,renderDraft} from '../agent-review.mjs';
import {draftPreview,draftFrames} from '../draft-preview.mjs';
import {knowledge} from '../creation-knowledge.mjs';

const program={name:'delayed',objects:[
  {id:'bg',kind:'rectangle',size:[640,360],props:{tint:'#123456',radius:0}},
  {id:'burst',component:'Splash',size:[120,120],from:98,to:118,props:{life:20}}
],components:[{name:'Splash',props:{life:{type:'number',label:'时长',default:18,range:[8,30],editable:true}}}],
checks:[{id:'burst',op:'props',frame:105,value:{life:11}}]};
function art(clock,extra='0'){
  return `const Splash=({time,motion,props}:any)=>{
    const t=Math.min(1,${clock}/props.life);
    return <svg width="120" height="120"><circle cx="60" cy="60" r={42*(1-t)+${extra}} fill="red"/></svg>
  }; export default {Splash};`;
}
function setup(t){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'vb-preview-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const {id,settings}=fixture(root,false);
  const config={id,settings:{...settings,seconds:4},brief:'',files:[],assertions:{categories:[]}};
  saveJson(path.join(root,'.studio.json'),config);
  saveJson(path.join(root,'scene.json'),program);
  fs.mkdirSync(path.join(root,'drawings'));
  const source=path.join(root,'drawings/art.tsx');
  return {root,config,source,signal:AbortSignal.timeout(60000)};
}

test('延迟图层按真实试改帧诊断源帧截断，局部帧修正后通过独显、合成与预览',async t=>{
  const {root,source,signal}=setup(t);
  assert.match(knowledge.scene.text,/motion\.localFrame/);
  assert.doesNotMatch(knowledge.drawing.text,/time 是局部帧/);
  const loop=creationLoop();
  for(const clock of ['time','(time+1)']){
    fs.writeFileSync(source,art(clock));
    await assert.rejects(checkWorkspace(root,signal,undefined,true),e=>{
      const issue=JSON.parse(e.message);
      assert.equal(e.site.pair.length,2);
      assert.equal(e.site.pair[0].data,e.site.pair[1].data);
      assert.equal(issue.trial.after,11);
      assert.deepEqual([issue.code,issue.object,issue.field,issue.frame],['CONTROL_UNCHANGED','burst','life',105],e.message);
      assert.equal(issue.clock,'saturated');
      assert.equal(loop.probe(e.message,clock).repeat,clock!=='time');
      assert.equal(loop.reject(issue,program,art(clock)),clock!=='time');
      assert.match(issue.reason,/20 → 11.*透明.*time=105.*localFrame=7/);
      assert.match(issue.fix,/motion.localFrame/);
      return true;
    });
    assert(!fs.existsSync(path.join(root,'.inspected.json')));
  }
  fs.writeFileSync(source,art('motion.localFrame'));
  const good=await checkWorkspace(root,signal);
  assert(good.details.verified.some(r=>r.id==='burst'&&r.key==='life'&&r.frame===105&&r.status==='verified'));
  // A clamp alone must not veto a property with a second, real use.
  fs.writeFileSync(source,art('time','props.life'));
  assert((await checkWorkspace(root,signal)).details.verified.some(r=>r.key==='life'&&r.status==='verified'));
});

test('未验收稿在隔离副本中更新真实像素，可定位问题帧，不写验收回执',async t=>{
  const {root,source,signal,config}=setup(t);
  fs.writeFileSync(source,art('time'));
  const events=[];
  const live=draftPreview({signal,delay:1,report:e=>events.push(e),
    render:(draft,stop)=>renderDraft(root,config,draft,stop)});
  t.after(()=>live.close());
  for(const clock of ['time','motion.localFrame']){
    live.update({...program,objects:[...program.objects,{kind:'audio',id:'unfinished',sound:{}}]},
      {'drawings/art.tsx':art(clock)},{frame:105});
    while(events.at(-1)?.status==='updating')await wait(20,undefined,{signal});
    const event=events.at(-1);
    assert(event.draft,JSON.stringify(event.status));
    assert.equal(event.frames[0],105);
    assert(PNG.sync.read(Buffer.from(event.image,'base64')).height>0);
  }
  const images=events.filter(e=>e.draft);
  assert.notEqual(images[0].revision,images[1].revision);
  assert(!PNG.sync.read(Buffer.from(images[0].image,'base64')).data.equals(PNG.sync.read(Buffer.from(images[1].image,'base64')).data));
  assert(!fs.existsSync(path.join(root,'.inspected.json')));
  assert.equal(fs.readFileSync(source,'utf8'),art('time'));
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(root,'scene.json'))),program);
});

test('无效版本保留上次画面并报告首行原因和版本，后续更新自动恢复',async t=>{
  const events=[],signal=AbortSignal.timeout(10000);
  const live=draftPreview({signal,delay:1,report:e=>events.push(e),render:({files})=>{
    if(files.bad)throw Error('t-2-0 keys[3].f 616 排在 630 之后 Bearer PRIVATE\nsecret');
    return {image:files.id,report:{frames:[0]}};
  }});
  t.after(()=>live.close());
  for(const files of [{id:'prior'},{bad:true},{id:'repaired'}]){
    live.update(program,files);
    while(events.at(-1)?.status==='updating')await wait(5,undefined,{signal});
  }
  const failure=events.find(e=>e.status==='incomplete');
  assert.equal(failure.revision.length,8);
  assert.match(failure.reason,/t-2-0.*616.*630/);
  assert.doesNotMatch(failure.reason,/PRIVATE|secret/);
  assert.deepEqual(events.filter(e=>e.draft).map(e=>e.image),['prior','repaired']);
});

test('连续编辑只展示最新版本，纯音频不刷新，通过验收和停止后都丢弃迟到结果',async()=>{
  const events=[],jobs=[],controller=new AbortController();
  const live=draftPreview({signal:controller.signal,delay:1,report:e=>events.push(e),render:({files},signal)=>{
    const job=Promise.withResolvers();
    jobs.push({signal,finish:()=>job.resolve({image:files.a,report:{frames:[0]}})});
    return job.promise;
  }});
  const next=async n=>{const signal=AbortSignal.timeout(2000);while(jobs.length<n)await wait(5,undefined,{signal});};
  const update=a=>live.update(program,{a});
  update('skip');update('old');await next(1);
  update('new');assert(jobs[0].signal.aborted);jobs[0].finish();await next(2);
  live.checked({source:'crop'});live.checked({source:'reference.mp4'});
  assert(!jobs[1].signal.aborted);
  jobs[1].finish();await wait(10);
  live.update({...program,objects:[...program.objects,{id:'fx',kind:'audio'}]},{a:'new'});
  await wait(10);assert.equal(jobs.length,2);
  update('late');await next(3);live.checked();jobs[2].finish();await wait(10);
  update('stopped');await next(4);controller.abort();jobs[3].finish();await live.close();
  assert.deepEqual(events.filter(e=>e.draft).map(e=>e.image),['new']);
});

test('无指定检查帧时以实际中点报告同组件的第一个失败，不把入点当失败帧',async t=>{
  const {root,source,signal}=setup(t);
  fs.writeFileSync(source,art('time'));
  const objects=Array.from({length:48},(_,i)=>({...program.objects[1],id:'pop-'+i}));
  saveJson(path.join(root,'scene.json'),{...program,objects,checks:[]});
  await assert.rejects(checkWorkspace(root,signal),error=>{
    const issue=JSON.parse(error.message);
    assert.equal(issue.frame,107);
    assert.equal(issue.object,'pop-0');
    assert.match(issue.reason,/48 个实例/);
    assert(!issue.reason.includes('pop-1'));
    return true;
  });
});

test('短时变化优先于长时间字幕，问题帧优先且不越界，其他组件不触发停滞',()=>{
  const scene={timing:{duration:120,events:[]},objects:[program.objects[1],
    ...Array.from({length:8},(_,i)=>({id:'text'+i,from:i,to:120}))]};
  const changed=new Set(scene.objects.map(o=>o.id));
  assert.equal(draftFrames(scene,changed)[0],107);
  const frames=draftFrames(scene,changed,105);
  assert.equal(frames[0],105);
  assert(frames.length<=6&&frames.every(f=>f>=0&&f<120));
  const loop=creationLoop();
  const probe=(component,revision)=>loop.probe(JSON.stringify({code:'CONTROL_UNCHANGED',clock:'saturated',
    component,object:'pop',field:'life',reason:'unchanged'}),revision);
  assert(!probe('A','1').repeat);
  assert(!probe('B','2').repeat);
  loop.rendered();
  assert(!probe('B','3').repeat);
});
