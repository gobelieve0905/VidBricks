import assert from 'node:assert/strict';
import {test} from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {renderStream} from './frame-pipeline.mjs';
import {wave} from './pcm.mjs';

test('interleaved 48 kHz PCM clamps at the signed 16-bit limits',()=>{
  const data=wave([-40000,40000,-1,1],2);
  assert.equal(data.readUInt32LE(24),48000);
  assert.equal(data.readUInt16LE(22),2);
  assert.equal(data.readUInt32LE(40),8);
  assert.deepEqual([0,1,2,3].map(i=>data.readInt16LE(44+i*2)),[-32768,32767,-1,1]);
});

// Isolated headless shell, Swift toolchain and ffprobe are required for the macOS integration tests.
test('switch capture on overlay and transparency without changing the final pixels',
  {skip:process.platform!=='darwin'},async t=>{
    const base=fs.mkdtempSync(path.join(os.tmpdir(),'render-test-'));
    t.after(()=>fs.rmSync(base,{recursive:true,force:true}));
    const options={
      job:{scene:{width:320,height:180,fps:30}},count:6,channels:2,
      makeAudio:()=>new Int16Array(6*1600*2),
      script:`
        const stage=document.querySelector('#stage');
        const canvas=document.createElement('canvas');
        canvas.width=320;canvas.height=180;
        canvas.dataset.frameSurface='';
        canvas.style.display='block';
        stage.append(canvas);
        const ctx=canvas.getContext('2d');
        const overlay=document.createElement('span');
        overlay.style.cssText='position:absolute;inset:10px;background:#fff8';
        window.seekFrame=async f=>{
          overlay.remove();
          ctx.fillStyle='rgb('+f*30+',40,60)';
          ctx.fillRect(0,0,320,180);
          if(f===1)stage.append(overlay);
          if(f===3)ctx.clearRect(0,0,1,1);
          document.body.dataset.frame=String(f);
        };`
    };
    const raw=path.join(base,'auto');
    const auto=await renderStream({...options,raw,mode:'opaque-canvas'});
    assert.deepEqual(auto.routesByFrame,['canvas','screen','canvas','screen','canvas','canvas']);
    assert.equal(auto.checkedFrames,0);
    assert.equal(fs.existsSync(path.join(raw,'output.mp4')),true);
    assert.equal(fs.readdirSync(raw).some(n=>n.endsWith('.png')),false);
    const control=path.join(base,'control');
    await renderStream({...options,raw:control});
    const hashes=dir=>JSON.parse(fs.readFileSync(path.join(dir,'rgba-hashes.json')));
    assert.deepEqual(hashes(raw),hashes(control));
    assert.equal(new Set(hashes(raw)).size,options.count);
    await assert.rejects(renderStream({...options,raw}),/empty render directory/);
    const failed=path.join(base,'failed');
    await assert.rejects(renderStream({...options,raw:failed,workers:2}),/verified RGBA/);
    await assert.rejects(renderStream({...options,raw:failed,
      verifySource(){throw Error('source changed')}}),/source changed/);
    assert(!fs.existsSync(path.join(failed,'partial.mp4')));
    assert(!fs.existsSync(path.join(failed,'output.mp4')));
  });
