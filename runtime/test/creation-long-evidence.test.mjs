import './offline-environment.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import {PNG} from 'pngjs';
import {evidenceLedger} from '../../src/agent-feedback.mjs';
import {modelUsage} from '../../src/model-usage.mjs';
import {assessDelivery} from '../design-evidence.mjs';

function picture(width,height,paint,filterType=0){
  const data=Buffer.alloc(width*height*4);
  for(let y=0;y<height;y++)for(let x=0;x<width;x++)data.set(paint(x,y),4*(y*width+x));
  return {type:'image',mimeType:'image/png',data:PNG.sync.write({width,height,data},{filterType}).toString('base64')};
}
const sea=[22,55,86,255],sail=[244,242,238,255];
const sailing=(x,filter)=>picture(4,2,(u,v)=>u===x&&v===0?sail:sea,filter);
const left=sailing(0),right=sailing(3);
const draft={composition:'harbor',revision:'source-A',width:4,height:2,w:4,h:2,fps:30};
function reply(frames,images,view={}){
  const details={...draft,...view,receipt:'returned',observed:null,clientReceived:null};
  details.frames=frames.map(frame=>({frame,seconds:frame/details.fps}));
  return {details,content:[{type:'text',text:JSON.stringify(details)},...images]};
}
const read=(ledger,frames,images,view,tool='video_frames')=>ledger.capture(tool,async()=>reply(frames,images,view));
const inspect=(ledger,frames=[0,1])=>ledger.frameEvidence(draft.composition,draft.revision,frames);
function check(ledger,frames,{kind='change',goal='帆船经过港口',composition=draft.composition,revision=draft.revision}={}){
  const observed=ledger.summary().drafts.filter(r=>r.revision===revision&&r.composition===composition&&!r.layer&&!r.cropped&&!r.unusable).flatMap(r=>r.frames);
  return assessDelivery({ledger,observed,task:{design:{outcomes:[{kind,goal}]}},
    review:{pass:true,outcomes:[{frames,pass:true,finding:goal}]},
    scene:{id:composition,objects:[],timing:{duration:50_000}},details:{revision,validation:{requirements:{items:[]}}}}).items[0];
}

test('同版 512、513 及 4096 张返回后，已核对和首次引用的早期目标都可复查',async()=>{
  const ledger=evidenceLedger();
  for(let frame=0;frame<4096;frame++){
    const result=await read(ledger,[frame],[frame%2?right:left]);
    if([511,512,4095].includes(frame)){
      assert.equal(check(ledger,[1,0]).status,'passed');
      assert.equal(result.details.observed,null);
      assert.equal(result.details.clientReceived,null);
    }
  }
  assert.equal(ledger.differentFrames(draft.composition,draft.revision,[2,3]),true);
  assert.equal(ledger.summary().drafts[0].frames.length,4096);
  const version=ledger.frameEvidenceVersion();
  const repeated=await read(ledger,[1,0,1],[right,left,right],{},'video_pick');
  assert.deepEqual(repeated.details.frames.map(f=>f.frame),[1,0,1]);
  assert.equal(ledger.frameEvidenceVersion(),version);
  assert.equal(ledger.counts.repeatFrames,3);
  assert.equal(JSON.stringify(ledger.summary()).includes(left.data),false);
  ledger.reset();
  assert.equal(ledger.differentFrames(draft.composition,draft.revision,[0,1]),false);
  assert.deepEqual(ledger.summary().drafts,[]);
});

test('内容相同的不同编码、透明像素和无效图片均不能伪造前后变化',async()=>{
  const ledger=evidenceLedger(),reencoded=sailing(0,1);
  assert.notEqual(reencoded.data,left.data);
  await read(ledger,[0,1],[left,reencoded]);
  assert.equal(inspect(ledger).status,'unchanged');
  assert.match(check(ledger,[0,1]).issue,/内容相同/);
  await read(ledger,[2,3],[sea,sail].map(([r,g,b])=>picture(4,2,()=>[r,g,b,0])));
  assert.equal(inspect(ledger,[2,3]).status,'unchanged');
  await read(ledger,[4,5],[{...left,data:'broken'},picture(3,2,()=>sail)]);
  assert.deepEqual(inspect(ledger,[4,5]),{status:'missing',missing:[4,5]});
  assert.equal(check(ledger,[4,5],{kind:'visual'}).status,'unverified');
  assert.equal(ledger.diagnostics().frameEvidence.unreadable,2);
  assert.equal(inspect(ledger,[0,0]).status,'insufficient');
  await read(ledger,[6,7],[left]);
  assert.match(check(ledger,[6,7]).issue,/第 7 帧/);
});

test('合成、换源版本、局部、独显、时间基准和尺寸隔离，补取后多个视图都可复查',async()=>{
  const ledger=evidenceLedger();
  await read(ledger,[0],[left]);
  for(const view of [{composition:'other'},{revision:'source-B'},{asset:'clip'},{layer:'sail'},
    {box:{x:1,y:0,width:3,height:2}},{crop:{x:0,y:0,width:2,height:1}},{status:'preview',final:false}]){
    await read(ledger,[1],[right],view);
    assert.deepEqual(inspect(ledger),{status:'missing',missing:[1],maxEdge:4});
  }
  for(const view of [{fps:24},{clock:'presentation'},{width:12,height:6}]){
    await read(ledger,[1],[right],view);
    assert.equal(inspect(ledger).status,'incompatible');
  }
  const small={w:2,h:1};
  await read(ledger,[1],[picture(2,1,()=>sail)],small);
  assert.match(check(ledger,[0,1]).issue,/同一尺寸和帧率/);
  await read(ledger,[0],[picture(2,1,()=>sea)],small,'video_pick');
  assert.equal(check(ledger,[0,1]).status,'passed');
  await read(ledger,[1],[left],{box:{x:0,y:0,width:4,height:2}});
  assert.equal(inspect(ledger).status,'changed');
  await read(ledger,[0],[right],{revision:'source-B'});
  assert.equal(check(ledger,[0,1],{revision:'source-B'}).status,'unverified');
  assert.equal(check(ledger,[0,1]).status,'passed');
  assert.equal(ledger.frameEvidence(draft.composition,draft.revision,[0,1],()=>false).status,'subject');
});

test('资源紧张优先保留已引用目标，缺失时只补所需帧，不抹掉返回记录',async()=>{
  const ledger=evidenceLedger({maxFingerprints:4});
  await read(ledger,[0,1],[left,right]);
  assert.equal(check(ledger,[0,1]).status,'passed');
  await read(ledger,[2,3,4],[left,right,left]);
  assert.equal(check(ledger,[0,1]).status,'passed');
  assert.deepEqual(inspect(ledger,[2,3]),{status:'missing',missing:[2],maxEdge:4});
  const pending=check(ledger,[2,3]);
  assert.equal(pending.status,'unverified');
  assert.match(pending.issue,/第 2 帧.*video_pick.*video_frames.*maxEdge=4/);
  assert.equal(check(ledger,[2],{kind:'visual'}).status,'passed');
  assert.deepEqual(ledger.summary().drafts[0].frames,[0,1,2,3,4]);
  assert.equal(ledger.diagnostics().frameEvidence.evicted,1);
  await read(ledger,[2],[left]);
  assert.equal(check(ledger,[2,3]).status,'passed');
  ledger.reset();
  assert.equal(ledger.diagnostics().frameEvidence,undefined);
});

test('教学字幕跨工作区截图和连续观察核对，分段混音按本合成实际返回区间计',async()=>{
  const ledger=evidenceLedger(),view={composition:'lecture',revision:'lesson',width:6,height:3,w:6,h:3,fps:25};
  const subtitle=(x,y)=>y===2&&x%2===0?sail:sea;
  const goal={...view,goal:'字幕出现'};
  const before=reply([70],[picture(6,3,()=>sea)],{...view,captured:'first'});
  ledger.observe({type:'tool_execution_end',toolName:'video_workspace',result:before});
  const after=reply([99],[picture(6,3,subtitle)],view);
  const watch={type:'tool_execution_end',toolName:'video_write',result:{details:{watch:after.details},content:[...before.content,...after.content]}};
  ledger.observe({...watch,isError:true});
  assert.equal(check(ledger,[70,99],goal).status,'unverified');
  ledger.observe(watch);
  assert.equal(check(ledger,[70,99],goal).status,'passed');
  const audio=(from,to,override={})=>ledger.observe({type:'tool_execution_end',toolName:'video_audio',result:{
    details:{...view,from,to,levels:[[from,0,0,0]],...override}}});
  const mix={...goal,kind:'audio',goal:'旁白停顿'};
  audio(60,71);
  for(const override of [{composition:'other'},{layer:'voice'},{asset:'music'},{revision:'old'},{final:false}])audio(99,105,override);
  assert.match(check(ledger,[70,99],mix).issue,/video_audio.*第 99 帧/);
  audio(99,105,{clip:true});
  assert.equal(check(ledger,[70,99],mix).status,'passed');
  assert.equal(ledger.counts.clips,0);
  assert.ok(ledger.summary().audio.every(a=>!a.clip&&!a.listened));
});

test('素材同帧不同时间点与重复返回的计数在草稿及用量入口一致',async()=>{
  const ledger=evidenceLedger(),meter=modelUsage();
  const result=reply([2,2,2],[left,left,left],{asset:'video',clock:'presentation'});
  result.details.frames.forEach((f,i)=>{f.seconds=i===1?.081:.08;});
  const event={type:'tool_execution_end',toolName:'video_frames',result};
  ledger.observe(event);
  await meter.wrap(async({onModelEvent})=>onModelEvent(event))({prompt:''});
  assert.deepEqual(ledger.summary().sources[0].frames,[2,2]);
  assert.equal(ledger.counts.frameImages,3);
  assert.equal(ledger.counts.uniqueFrames,2);
  assert.equal(ledger.counts.repeatFrames,1);
  assert.deepEqual(meter.snapshot().evidence,{initialImages:0,...ledger.counts});
});
