import assert from 'node:assert/strict';
import path from 'node:path';
import {startEditor} from '../../runtime/editor.mjs';
import {withPage} from './browser.mjs';

// Sample the actual editor, including layout and its normal display-paced rAF.
// A published frame observed at rAF is not a hardware presentation timestamp.
export async function measureEditor(directory,{video=false}={}){
  const server=await startEditor({directory,executable:path.join(directory,'offline-only'),hotfixes:{current:()=>undefined}});
  let report;
  try{
    await withPage({script:'window.seekFrame=()=>{}',job:{scene:{width:1440,height:900}}},async({page})=>{
      const errors=[];
      page.on('pageerror',error=>errors.push(error.message));
      await page.evaluateOnNewDocument(()=>{
        const send=window.fetch.bind(window);
        window.fetch=(url,options)=>{
          const u=new URL(url,location.href);
          if(u.origin!==location.origin||u.pathname==='/ai')throw Error('Offline benchmark');
          return send(url,options);
        };
      });
      await page.goto(server.url);
      await page.waitForFunction(()=>window.vidbricks&&document.body.dataset.frame==='0');
      const heap=async()=>Math.round((await page.metrics()).JSHeapUsedSize/1024);
      const before=await heap();
      const playback=await page.evaluate(async()=>{
        const studio=window.vidbricks,rAF=()=>new Promise(resolve=>requestAnimationFrame(resolve));
        const tree=document.querySelector('#agent-layers').shadowRoot;
        tree.querySelector('.row[data-id] .name').click();
        await studio.seek(0);
        const times=[],widths=new Set();
        let last=0;
        const started=performance.now();
        await studio.play();
        do{
          await rAF();
          const at=Number(document.body.dataset.frame);
          if(Number.isFinite(at)&&at!==last){
            times.push(performance.now()-started);last=at;
            const canvas=document.querySelector('#art canvas[data-frame-surface]');
            if(canvas)widths.add(canvas.width);
          }
          if(performance.now()-started>15000)throw Error('Playback did not finish');
        }while(studio.playback().playing);
        const elapsedMs=performance.now()-started;
        await rAF();
        const {frame,duration,fps}=studio.playback();
        return {elapsedMs,frame,duration,fps,observed:times.length,observedFps:1000*times.length/elapsedMs,
          skipped:duration-1-times.length,intervals:times.slice(1).map((t,i)=>t-times[i]),widths:[...widths]};
      });
      assert.equal(playback.frame,playback.duration-1);
      assert(playback.observed>0);
      const afterPlayback=await heap();
      const pause=await page.evaluate(async()=>{
        const studio=window.vidbricks,menu=document.querySelector('#previewQuality');
        const frame=()=>new Promise(resolve=>requestAnimationFrame(resolve));
        const samples=[];
        for(const choice of ['1','.75','.5','.25','auto']){
          menu.value=choice==='auto'?choice:String(+choice);
          menu.dispatchEvent(new Event('change'));
          await studio.seek(0);
          await studio.play();
          const limit=performance.now()+5000;
          while(!(Number(document.body.dataset.frame)>0)){
            if(performance.now()>limit)throw Error('Missing playback frame');
            await frame();
          }
          const canvas=document.querySelector('#art canvas[data-frame-surface]');
          const width=studio.composition().width;
          if(canvas&&choice!=='auto'&&canvas.width!==width*Number(choice))throw Error('Unexpected preview resolution');
          const at=studio.playback().frame,start=performance.now();
          studio.pause();
          do{
            if(performance.now()>limit)throw Error('Pause did not restore the full frame');
            await frame();
          }while(document.body.dataset.frame!==String(at)||canvas&&canvas.width!==width);
          samples.push(performance.now()-start);
        }
        return samples;
      });
      const ruler=await page.evaluate(()=>{
        const line=document.querySelector('#agent-layers').shadowRoot.querySelector('.ruler .track');
        const {left,top,width}=line.getBoundingClientRect();
        return {left,top,width:line.clientWidth,visible:Math.min(width,innerWidth-left-10)};
      });
      const click=[],drag=[];
      // From dispatch through publication and the next display opportunity;
      // includes the automation round trip, not just JavaScript execution time.
      for(let i=0;i<10;i++){
        const x=Math.round(ruler.left+ruler.visible*(.1+i*.08)),y=ruler.top+8;
        const finish=i%2?Math.round(ruler.left+ruler.visible*.12):x;
        const at=Math.round((finish-ruler.left)/ruler.width*playback.duration);
        await page.mouse.move(x,y);
        let start=performance.now();
        await page.mouse.down();
        if(i%2){await page.mouse.move(finish,y,{steps:6});start=performance.now();}
        await page.mouse.up();
        await page.waitForFunction(at=>document.body.dataset.frame===String(at)&&window.vidbricks.playback().frame===at,
          {timeout:4000},at);
        await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>resolve())));
        (i%2?drag:click).push(performance.now()-start);
      }
      const feedback=[];
      const center=await page.$eval('#surface',node=>{
        const r=node.getBoundingClientRect();return [r.left+r.width/2,r.top+r.height/2];
      });
      await page.mouse.move(...center);await page.mouse.down();
      for(let i=1;i<=8;i++){
        const start=performance.now();
        await page.mouse.move(center[0]+i*6,center[1]+i*3);
        await page.waitForFunction(()=>!document.querySelector('#alignment').hidden&&
          document.body.dataset.frame===String(window.vidbricks.playback().frame),{timeout:4000});
        await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>resolve())));
        feedback.push(performance.now()-start);
      }
      await page.keyboard.press('Escape');await page.mouse.up();
      await page.waitForFunction(()=>document.querySelector('#alignment').hidden&&
        document.body.dataset.frame===String(window.vidbricks.playback().frame));
      const exactWidth=await page.evaluate(()=>document.querySelector('#art canvas[data-frame-surface]')?.width??null);
      if(exactWidth!==null)assert.equal(exactWidth,await page.evaluate(()=>window.vidbricks.composition().width));
      const summary=values=>{
        const sorted=values.toSorted((a,b)=>a-b);
        return {samples:values.length,p50:sorted[Math.ceil(values.length*.5)-1],p95:sorted[Math.ceil(values.length*.95)-1]};
      };
      const {intervals,...stats}=playback;
      report={...stats,exactWidth,frameIntervalMs:summary(intervals),timelineClickMs:summary(click),
        scrubReleaseMs:summary(drag),canvasDragMs:summary(feedback),pauseRestoreMs:summary(pause),
        jsHeapKiB:{before,afterPlayback,afterScrub:await heap()}};
      if(video){
        report.video=await page.evaluate(async()=>{
          const seekMs=[],studio=window.vidbricks;
          const active=()=>[...document.querySelectorAll('#art video')].filter(v=>v.getClientRects().length);
          const samples=[6,7,8,7,6,5,4,36,13,72,13,36];
          for(const at of samples){
            const start=performance.now();
            await studio.seek(at);
            seekMs.push(performance.now()-start);
            const visible=active(),v=visible[0];
            if(visible.length!==1||v.seeking||v.readyState<2||Math.abs(v.currentTime-(at+.25)/30)>.001||
               document.querySelectorAll('#art video').length>3)throw Error('Stale or unbounded video preview at '+at);
          }
          await Promise.all([studio.seek(10),studio.seek(50),studio.seek(24)]);
          if(document.body.dataset.frame!=='24'||Math.abs(active()[0].currentTime-24.25/30)>.001)
            throw Error('Superseded video seek was published');
          return {samples,seekMs};
        });
      }
      assert.deepEqual(errors,[]);
    });
  }finally{await server.close();}
  return report;
}
