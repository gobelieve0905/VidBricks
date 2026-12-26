import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {PNG} from 'pngjs';
import {fixture} from './creation-case.mjs';
import {createAgentDraft} from '../../src/agent-draft.mjs';
import {assessDelivery} from '../design-evidence.mjs';
import {evidenceLedger} from '../../src/agent-feedback.mjs';
import {checkDraftOutput,deliveryIssue,requireDesign,noteDelivery} from '../../src/design-review.mjs';
import {agentContract} from '../../src/video-guide.mjs';

const json=r=>JSON.parse(r.content[0].text);
for(const [subject,kind] of [['风向标','change'],['音乐会标题','visual']]){
  test('内置 Agent 只在用户对话确认后允许写入，临时渲染不产生候选 · '+subject,{timeout:120000},async t=>{
    const root=fs.mkdtempSync(path.join(os.tmpdir(),'vb-design-turn-'));
    const {id,doc}=fixture(root,false),seen=[];
    let approval={approved:false,feedback:'请把主体调亮'};
    const task=await createAgentDraft({root,id,doc,signal:t.signal,prompt:'请制作'+subject+'，静音',
      requireDesignApproval:true,confirmDesign:async request=>{seen.push(request);return approval;}});
    t.after(()=>{task.close();fs.rmSync(root,{recursive:true,force:true});});
    // Each render gets its own deadline. Earlier review rounds must not consume it.
    const execute=(name,args)=>task.execute(name,args,AbortSignal.any([t.signal,AbortSignal.timeout(45000)]));
    const work=(action,args)=>execute('video_workspace',{action,...args});
    const input={width:640,height:360,fps:30,seconds:2,soundtrack:false,objects:[
      {id:'base',kind:'rectangle',pivot:[320,180],size:[640,360],color:'#222244'},
      {id:'stamp',kind:'image',path:'gel-0.svg',pivot:[90,90],size:[48,48]},
      {id:'mark',kind:kind==='change'?'ellipse':'text',text:subject,size:[180,86],pivot:[320,180],
        keys:[{f:0,x:-60},{f:55,x:60}]}
    ]};
    if(kind==='change')delete input.objects[1].text;
    const content=JSON.stringify(input);
    const name='work/study.json';
    const spec={path:name,maxEdge:320,frames:[0,55],outcomes:[{goal:subject,kind},{goal:'全程静音',kind:'audio'}]};
    const stage=()=>execute('video_write',{path:'scene.json',content});
    await assert.rejects(stage(),/确认/);
    const initial=json(await execute('studio_selection'));
    await assert.rejects(execute('studio_preview',{revision:initial.revision,operations:[]}),/确认/);
    await work('write',{path:name,content});
    const privateView=await work('view',spec);
    assert.equal(privateView.content.filter(b=>b.type==='image').length,2);
    assert.equal(seen.length,0);
    await assert.rejects(work('present',{...spec,frames:[0,0]}),/不同/);
    const declined=json(await work('present',spec));
    assert.equal(declined.status,'declined');
    assert.equal(declined.feedback,approval.feedback);
    assert.equal(seen[0].images.length,2);
    assert.equal(seen[0].design,true);
    assert.equal(task.snapshot().next,undefined);
    assert.equal(task.snapshot().metrics.frameImages,0);
    await assert.rejects(work('acknowledge',{designRevision:declined.designRevision}),/用户/);
    await assert.rejects(stage(),/确认/);
    approval=true;
    const ok=json(await work('present',spec));
    assert.equal(ok.status,'approved');
    await stage();
    assert.match(task.snapshot().issue,/video_verify/);
    const frames=kind==='change'?[0,55]:[20];
    const {revision}=json(await execute('video_pick',{source:'draft',frames}));
    const mix=json(await execute('video_audio',{from:0,to:60}));
    assert.equal(mix.revision,revision);
    assert.equal(mix.levels.length,60);
    assert.ok(mix.levels.every(([,peak])=>peak===0));
    const outcomes=[{frames,finding:subject,pass:true},{frames:[0,59],finding:'整段混音峰值为零',pass:true}];
    const report=json(await execute('video_verify',{review:{revision,pass:true,outcomes}}));
    assert.equal(report.delivery.status,'passed',JSON.stringify(report.delivery));
    assert.equal(task.snapshot().issue,undefined);
    assert.equal(task.snapshot().checked,true);
    const checked=task.snapshot();
    await checkDraftOutput(root,id,checked);
    const asset=path.join(root,'public','gel-0.svg'),original=fs.readFileSync(asset);
    fs.copyFileSync(path.join(root,'public','gel-1.svg'),asset);
    await assert.rejects(checkDraftOutput(root,id,checked),/已变/);
    fs.writeFileSync(asset,original);
    const next=json(await work('present',spec));
    assert.notEqual(ok.designRevision,next.designRevision);
    const stale=json(await execute('video_verify',{}));
    assert.equal(stale.delivery.status,'unverified');
    assert.ok(task.snapshot().issue);
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(root,'vidbricks-project.json'))),doc.manifest);
  });
}

test('短入口同时包含对话审图、自主制作和当前版本复核',()=>{
  const guide=agentContract();
  assert.match(guide,/一张或多张/);
  assert.match(guide,/确认后再修改/);
  assert.match(guide,/video_frames/);
  assert.match(guide,/review\.outcomes/);
});

test('拒绝空白的失败原因，未请求目标验收时不虚报已通过',()=>{
  const task={},details={revision:'rev',validation:{requirements:{items:[]}}};
  const input={task,details,scene:{objects:[]},observed:[]};
  assert.equal(assessDelivery(input).status,'not_requested');
  details.delivery=assessDelivery({...input,review:{pass:false,issues:[' ','']}});
  assert.equal(details.delivery.status,'unverified');
  assert.equal(noteDelivery(task,'draft',{details}),false);
  assert.ok(deliveryIssue(task,undefined,'draft'));
});

test('动作须有本版可比画面，音频须有完整混音证据，类型由需求决定',async()=>{
  const ledger=evidenceLedger(),revision='current';
  const task={design:{outcomes:[{goal:'渐变',kind:'change'},{goal:'留白段静音',kind:'audio'}]}};
  const check=()=>assessDelivery({task,ledger,scene:{id:'poster',objects:[],timing:{duration:90}},
    observed:[3,4],details:{revision,validation:{requirements:{items:[]}}},
    review:{pass:true,outcomes:[{frames:[3,4],finding:'色彩过渡',pass:true},{frames:[4],finding:'混音静音',pass:true}]}});
  const mix=layer=>ledger.observe({type:'tool_execution_end',toolName:'video_audio',result:{details:{layer,revision,from:4,to:7,levels:[[4,0,0,0]]}}});
  const pictures=(data,w=200,layer)=>ledger.capture('video_frames',async()=>({
    details:{revision,composition:'poster',frames:[{frame:3,seconds:.1},{frame:4,seconds:.13}],w,h:200,layer},
    content:data.map(value=>({type:'image',mimeType:'image/png',data:PNG.sync.write({
      width:w,height:200,data:Buffer.alloc(w*200*4,value.charCodeAt(0))
    }).toString('base64')}))}));
  await pictures(['a','a']);await pictures(['a','b'],200,'isolated');
  assert.equal(check().items[0].status,'unverified');
  await pictures(['x','y']);mix('music');
  assert.equal(check().items[1].status,'unverified');
  mix();assert.equal(check().status,'passed');
  ledger.reset();assert.equal(check().status,'unverified');
  assert.throws(()=>requireDesign({design:{status:'awaiting_user'}}),/确认/);
  assert.equal(deliveryIssue({}, {deferred:'缺少素材'},'rev').includes('缺少素材'),true);
  assert.equal(deliveryIssue({prompt:'静态海报，无需展示玩法'},null,'rev'),undefined);
  assert.match(deliveryIssue({prompt:'参考原片玩法'},null,'rev'),/video_verify/);
});
