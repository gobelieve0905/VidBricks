import './offline-environment.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fixture} from './creation-case.mjs';
import {createAgentDraft} from '../../src/agent-draft.mjs';

test('实际渲染连续多页后仍能复核早期设计，任意重看和分段音频互不替代',async t=>{
  const root=fs.mkdtempSync(path.join(process.env.VIDBRICKS_HOME,'sequence-'));
  const {id,doc}=fixture(root,false);
  const settings={width:320,height:180,fps:30,seconds:18};
  const draft=await createAgentDraft({root,id,doc,prompt:'制作指针移动的计量演示，保持静音',settings,
    signal:t.signal,requireDesignApproval:true,confirmDesign:async()=>true});
  t.after(()=>draft.close());
  const call=async(name,args)=>{
    const r=await draft.execute(name,args);
    assert.ok(!r.isError,r.content[0].text);
    return JSON.parse(r.content[0].text);
  };
  const content=JSON.stringify({objects:[
    {id:'dial',kind:'rectangle',size:[296,120],pivot:[160,90],color:'#202635'},
    {id:'needle',kind:'rectangle',size:[16,94],pivot:[32,90],color:'#fff099',keys:[{f:0},{f:8,x:216}]}
  ]});
  const work='work/gauge.json',frames=[0,8];
  await call('video_workspace',{action:'write',path:work,content});
  await call('video_workspace',{action:'present',path:work,frames,outcomes:[{goal:'指针移动',kind:'change'}]});
  await call('video_write',{path:'scene.json',content});
  const first=await call('video_pick',{source:'draft',frames,maxEdge:80});
  const {revision}=first;
  assert.equal(first.clientReceived,null);
  assert.equal(first.observed,null);
  const review={revision,pass:true,outcomes:[{frames,finding:'指针从左向右移动',pass:true}]};
  const verify=async()=>assert.equal((await call('video_verify',{review})).delivery.status,'passed');
  await verify();
  const end=settings.fps*settings.seconds;
  let offset=0;
  do{
    const page=await call('video_frames',{from:0,to:end,limit:137,maxEdge:80,offset,ifRevision:revision});
    assert.equal(page.revision,revision);
    assert.equal(page.frames[0].frame,offset);
    assert.equal(page.next??end,offset+page.returned);
    offset=page.next??end;
  }while(offset<end);
  assert.equal(offset,end);
  const again=await call('video_frames',{frames:[8,0,8],crop:{x:1,y:1,width:160,height:100},ifRevision:revision});
  assert.deepEqual(again.frames.map(f=>f.frame),[8,0,8]);
  assert.equal(again.w,160);
  const audio=await call('video_audio',{from:0,to:end,wav:true,ifRevision:revision});
  assert.equal(audio.listened,null);
  assert.equal(audio.clientReceived,null);
  assert.equal(audio.clip,true);
  assert.ok(audio.next>0&&audio.next<end);
  const more=await call('video_audio',{from:audio.next,to:end,ifRevision:revision});
  assert.equal(more.from,audio.to);
  await verify();
  const evidence=await call('video_task',{section:'evidence'});
  assert.ok(evidence.drafts.some(r=>!r.cropped&&r.frames.length===end));
  await call('video_write',{path:'scene.json',content:content.replace('#fff099','#cc4422')});
  await assert.rejects(draft.execute('video_frames',{frames,ifRevision:revision}),/版本已变化/);
});
