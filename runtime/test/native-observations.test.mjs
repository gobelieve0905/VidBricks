import './offline-environment.mjs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs';
import {spawnSync} from 'node:child_process';
import {PNG} from 'pngjs';
import {observe} from '../../src/agent-observe.mjs';
import {observedReferences} from '../agent-review.mjs';
import {hash} from '../../src/files.mjs';

test('外部逐帧凭据按实际像素和当前素材版本复核，换源失效',async t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'vb-external-evidence-'));
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const dir=path.join(root,'public');
 fs.mkdirSync(dir);
 const asset='input.webm',file=path.join(dir,asset);
 const manifest={publicDir:'public',compositions:[{id:'draft',fps:10}]};
 const files=[{path:asset,kind:'video',reference:true}];
 const frames=Array.from({length:10},(_,i)=>i);
 const render=(filter)=>{
   const result=spawnSync('ffmpeg',['-v','error','-y','-f','lavfi','-i',filter,'-c:v','libvpx-vp9',file]);
   if(result.error?.code==='ENOENT')return false;
   assert.equal(result.status,0,String(result.stderr));
   return true;
 };
 const verify=nativeFrames=>observedReferences(root,manifest,files,[],undefined,new Set(),[{path:asset,nativeFrames}]);
 let previous;
 for(const filter of ['testsrc2=size=96x64:rate=10:duration=1','color=c=cyan:size=96x64:rate=10:duration=1']){
  if(!render(filter))return t.skip('本机缺少 ffmpeg');
  const read=()=>observe(root,'video_frames',{asset:'public/'+asset,frames,fps:10},undefined,{doc:{manifest}});
  const start=performance.now(),result=await read(),cold=performance.now()-start;
  const again=await read(),warm=performance.now()-start-cold;
  t.diagnostic('10 帧首次 '+Math.round(cold)+' ms，复读 '+Math.round(warm)+' ms');
  assert.equal(result.details.returned,10);
  assert.equal(result.details.observed,null);
  assert.deepEqual(result,again);
  const revision=hash(fs.readFileSync(file));
  const nativeFrames=result.content.filter(b=>b.type==='image').slice(0,2).map((b,frame)=>({
    revision,fps:10,frame,rgbaSha256:hash(PNG.sync.read(Buffer.from(b.data,'base64')).data)
  }));
  assert((await verify(nativeFrames)).has(asset));
  await assert.rejects(verify([{...nativeFrames[0],rgbaSha256:'0'.repeat(64)}]),/像素/);
  if(previous)await assert.rejects(verify(previous),/版本/);
  previous=nativeFrames;
 }
});
