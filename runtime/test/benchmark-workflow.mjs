// Disposable, local projects only. Browser memory is not included in host RSS.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {fixture,example} from './creation-case.mjs';
import {compileScene} from '../agent-scene.mjs';
import {replaceScene} from '../src/story.mjs';
import {templates} from '../src/effects.mjs';
import {listMedia} from '../media-library.mjs';
import {startEditor} from '../editor.mjs';
import {withPage} from '../../scripts/render/browser.mjs';
import {windowsEncoder} from '../../scripts/render/prepare.mjs';
import {reviewMerged} from '../agent-review.mjs';
import {prepare,still} from '../host.mjs';
import {mixAudio} from '../audio.mjs';
import {deliver} from '../delivery.mjs';
import {saveJson,hash} from '../../src/files.mjs';

function longProgram(directory,seconds){
  const file=path.join(directory,'public','test.webm');
  const ffmpeg=process.platform==='win32'?windowsEncoder().executable:'ffmpeg';
  execFileSync(ffmpeg,['-v','error','-f','lavfi','-i','testsrc2=size=320x180:rate=30:duration='+seconds,'-c:v','libvpx','-deadline','realtime',file]);
  const end=seconds*30;
  return {shots:[0,1,2].map(i=>({name:'镜头'+i,from:i*end/3,to:(i+1)*end/3})),
    objects:[
      {id:'clip',kind:'video',path:'test.webm',size:[320,180]},
      {id:'title',kind:'text',text:'镜头 · '+seconds,fontSize:24,size:[200,50],pivot:[320,35]},
      {id:'badge',kind:'image',path:'gel-1.svg',size:[50,50],pivot:[100,90],motion:{x:'300*t'}},
      ...[0,1,2].flatMap(i=>[0,1].map(j=>({id:'tone-'+i+'-'+j,kind:'audio',path:'hit.wav',from:i*end/3+j*4,to:i*end/3+j*4+15})))
    ]};
}

const cases=['40','100','500','members','15s','30s','60s'];
for(const key of cases.filter(k=>!process.argv[2]||process.argv.slice(2).includes(k))){
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'vb-matrix-'));
  const stats={operationId:randomUUID(),key,platform:process.platform,fps:30,width:640,height:360};
  const time=async(name,fn)=>{
    const start=performance.now();
    try{return await fn();}finally{stats[name]=Math.round(performance.now()-start);}
  };
  let editor;
  try{
    const body=fixture(directory,false),long=key.endsWith('s')&&key!=='members';
    const seconds=long?parseInt(key):3;
    const program=long?longProgram(directory,seconds):key==='members'?
      {objects:[{id:'burst',kind:'ellipse',size:[160,160]}]}:example(false,Number(key));
    const files=listMedia(directory,body.doc.manifest);
    const {scene}=compileScene(program,{...body,files,brief:'',settings:{...body.settings,seconds}});
    if(key==='members')scene.objects[0].effects=[{...templates[3],count:500}];
    const doc=replaceScene(body.doc,body.id,scene);
    saveJson(path.join(directory,'vidbricks-project.json'),doc.manifest);
    saveJson(path.join(directory,'vidbricks-refine.json'),doc.values);
    const assets=fs.readdirSync(path.join(directory,'public')).map(f=>fs.readFileSync(path.join(directory,'public',f)));
    stats.assets={count:assets.length,bytes:assets.reduce((sum,b)=>sum+b.length,0),digest:hash(Buffer.concat(assets))};
    const snapshot=await time('prepareMs',()=>prepare({directory,mode:'export'}));
    const image=await time('frameMs',()=>still(snapshot,0));
    stats.image=hash(image);
    editor=await startEditor({directory,hotfixes:{current:()=>undefined}});
    await withPage({script:'window.seekFrame=()=>{}',job:{scene:{width:1480,height:980}}},async({page})=>{
      page.setDefaultTimeout(30000);
      const errors=[];
      page.on('pageerror',e=>errors.push(e.message));
      await time('interactiveMs',async()=>{
        await page.goto(editor.url);
        await page.waitForFunction(()=>window.vidbricks);
      });
      const id=long?'badge':key==='members'?'burst':'gel-23';
      if(!long&&key!=='members')assert.equal(await page.$$eval('#hits [data-hit^="gel-"]:not(.outline)',nodes=>nodes.length),Number(key));
      await time('dragMs',async()=>{
        const rect=await page.$eval('#hits [data-hit="'+id+'"]:not(.outline)',n=>{
          const r=n.getBoundingClientRect();
          for(const dx of [.5,.2,.8])for(const dy of [.5,.2,.8]){
            const x=r.x+dx*r.width,y=r.y+dy*r.height;
            if(document.elementFromPoint(x,y)===n)return {x,y,width:0,height:0};
          }
          throw Error('目标被完全遮挡');
        });
        const x=rect.x+rect.width/2,y=rect.y+rect.height/2;
        await page.mouse.move(x,y);await page.mouse.down();
        await page.mouse.move(x+12,y+8,{steps:3});await page.mouse.up();
        assert.equal(await page.evaluate(()=>window.vidbricks.selection()[0]),id);
        assert.ok(await page.$eval('#undo',n=>!n.disabled));
        await page.click('#undo');
      });
      await time('seekMs',()=>page.evaluate(async f=>{await window.vidbricks.seek(f);await window.vidbricks.seek(0);},seconds*30-1));
      if(long)stats.playback=await page.evaluate(async()=>{
        const player=window.vidbricks;
        await player.play();
        const start=performance.now(),frames=new Set();
        while(performance.now()-start<1500){
          await new Promise(requestAnimationFrame);frames.add(player.playback().frame);
        }
        player.pause();
        return {observed:frames.size,elapsedMs:Math.round(performance.now()-start),last:player.playback().frame};
      });
      assert.deepEqual(errors,[]);
    });
    if(!long){
      await time('reviewMs',()=>reviewMerged(directory,doc,body.id,AbortSignal.timeout(120000)));
    }
    if(long){
      await time('mixMs',()=>mixAudio(snapshot,{signal:AbortSignal.timeout(30000)}));
      const target=path.join(directory,'out.mp4');
      const abort=new AbortController();abort.abort();
      await assert.rejects(deliver(snapshot,target,{signal:abort.signal}));
      assert.ok(!fs.existsSync(target));
      stats.cancelledFiles=fs.readdirSync(directory).filter(n=>n.includes('out.mp4')).length;
      await time('exportMs',()=>deliver(snapshot,target,{signal:AbortSignal.timeout(240000)}));
      stats.outputBytes=fs.statSync(target).size;
    }
    stats.result='passed';
  }catch(e){
    stats.result='failed';stats.error=e.message.replaceAll(directory,'<fixture>').slice(0,180);process.exitCode=1;
  }finally{
    stats.hostPeakKiB=process.resourceUsage().maxRSS;
    console.log(JSON.stringify(stats));
    try{await editor?.close();}finally{fs.rmSync(directory,{recursive:true,force:true});}
  }
}
