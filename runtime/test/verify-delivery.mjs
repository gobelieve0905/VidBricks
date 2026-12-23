import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {startEditor} from '../editor.mjs';
import {withPage} from '../../scripts/render/browser.mjs';

const out=path.resolve(process.argv[2]);
const directory=path.join(out,'潮汐');
const check=fs.mkdtempSync(path.join(out,'editor-'));
const dest=path.join(directory,'exports');
const before=fs.readdirSync(directory).includes('exports')?fs.readdirSync(dest):[];
const fresh=()=>fs.readdirSync(dest).filter(f=>!before.includes(f));
const server=await startEditor({directory});
console.log(check);
const record={};
const save=(key,data)=>{
  record[key]=data;
  console.log(key,data);
  fs.writeFileSync(path.join(check,'checks.json'),JSON.stringify(record,null,2));
};
try {
  await withPage({script:'window.seekFrame=()=>{}',job:{scene:{width:1440,height:940}}},async({page})=>{
    if(process.env.VB_TEST_PLATFORM)await page.evaluateOnNewDocument(platform=>{
      Object.defineProperty(navigator,'platform',{value:platform});
    },process.env.VB_TEST_PLATFORM);
    const errors=[];
    page.on('pageerror',err=>errors.push(err.message));
    await page.evaluateOnNewDocument(()=>{
      const create=AudioContext.prototype.createBufferSource;
      AudioContext.prototype.createBufferSource=function(){
        const node=create.call(this);
        const analyser=this.createAnalyser();
        node.connect(analyser);
        window.measure=()=>{
          const samples=new Float32Array(analyser.fftSize);
          analyser.getFloatTimeDomainData(samples);
          return Math.max(...samples.map(Math.abs));
        };
        return node;
      };
    });
    const shot=name=>page.screenshot({path:path.join(check,name+'.png')});
    try {
      await page.goto(server.url);
      await page.waitForFunction(()=>window.vidbricks && document.body.dataset.frame==='0');
      await page.click('#play');
      await page.waitForFunction(()=>window.measure?.()>.01&&window.vidbricks.playback().frame>=8,{timeout:7000});
      save('audio',await page.evaluate(()=>({peak:window.measure(),...window.vidbricks.playback()})));
      await page.click('#play');
      await page.waitForFunction(()=>window.measure()===0);
      await page.evaluate(()=>window.vidbricks.seek(120));
      assert(Math.abs(await page.$eval('#art video',video=>video.currentTime)-90.25/30)<.001);
      await shot('workspace');
      const layer=async id=>page.evaluate(id=>{
        document.querySelector('#agent-layers').shadowRoot.querySelector('.row[data-id="'+id+'"] .name').click();
      },id);
      await layer('bed');
      await shot('music');
      await layer('sea');
      await shot('video');
      const seekTimes=await page.evaluate(async()=>{
        const studio=window.vidbricks;
        const field=()=>document.querySelector('#panel').shadowRoot.querySelector('[data-field=volume]');
        const control=field(),samples=[];
        for(const f of [121,122,123,124,125,126,51,52,17,198,120,17,198,120]){
          await studio.seek(f);
          const visible=[...document.querySelectorAll('#art video')].filter(v=>v.getClientRects().length);
          if(visible.length!==1||visible[0].seeking||control!==field())throw Error('视频或属性栏状态异常');
          samples.push([f,visible[0].currentTime]);
        }
        return samples;
      });
      for(const [f,time] of seekTimes)assert(Math.abs(time-(Math.floor(f*.75)+.25)/30)<.001);
      save('seekTimes',seekTimes);
      const aligned=await page.evaluate(()=>{
        const root=document.querySelector('#agent-layers').shadowRoot;
        const ruler=root.querySelector('.ruler .track');
        const x=ruler.getBoundingClientRect().left+parseFloat(getComputedStyle(ruler,'::after').left);
        const lines=[...root.querySelectorAll('.track>.playline')];
        return lines.length>0&&lines.every(line=>Math.abs(line.getBoundingClientRect().left-x)<1);
      });
      assert(aligned,'播放头与各轨道标线应对齐');
      const ruler=await page.evaluate(()=>{
        const node=document.querySelector('#agent-layers').shadowRoot.querySelector('.ruler .track');
        const {left,top,height}=node.getBoundingClientRect();
        return {x:left,y:top+height/2,width:node.clientWidth};
      });
      // A pointer hint may only seek a hidden video. The selected time
      // stays put until a click and a different click wins over the hint.
      await page.mouse.move(ruler.x+ruler.width/4,ruler.y);
      await page.waitForFunction(()=>[...document.querySelectorAll('#art video')].some(v=>
        !v.getClientRects().length&&!v.seeking&&v.readyState>=2&&Math.abs(v.currentTime-45.25/30)<.001));
      assert.equal(await page.evaluate(()=>window.vidbricks.playback().frame),120);
      assert(Math.abs(await page.$eval('#art video',v=>v.currentTime)-90.25/30)<.001);
      await page.mouse.click(ruler.x+ruler.width/4,ruler.y);
      await page.waitForFunction(()=>document.body.dataset.frame==='60');
      assert(Math.abs(await page.$eval('#art video',v=>v.currentTime)-45.25/30)<.001);
      await page.$eval('#currentFrame',input=>{
        input.value='160';
        input.dispatchEvent(new Event('input',{bubbles:true}));
      });
      await page.waitForFunction(()=>[...document.querySelectorAll('#art video')].some(v=>
        !v.getClientRects().length&&!v.seeking&&v.readyState>=2&&Math.abs(v.currentTime-120.25/30)<.001));
      assert.equal(await page.evaluate(()=>window.vidbricks.playback().frame),60);
      await page.mouse.move(ruler.x+10,ruler.y);
      await page.mouse.down();
      await page.mouse.move(ruler.x+ruler.width/4,ruler.y,{steps:8});
      await page.mouse.up();
      await page.waitForFunction(()=>document.body.dataset.frame==='60');
      await page.evaluate(()=>window.vidbricks.seek(120));
      const layerStyle=()=>page.$eval('#art [data-layer="sea"]',el=>[el.style.left,el.style.top,el.style.transform]);
      const initial=await layerStyle();
      const rect=await (await page.$('#hits [data-hit="sea"]')).boundingBox();
      const x=rect.x+rect.width/3,y=rect.y+rect.height*0.7;
      for(const cancel of [true,false]){
        await page.mouse.move(x,y);
        await page.mouse.down();
        await page.mouse.move(x+33,y-21,{steps:6});
        const moving=await layerStyle();
        assert.notDeepEqual(moving,initial);
        if(cancel)await page.keyboard.press('Escape');
        await page.mouse.up();
        if(!cancel){
          assert.deepEqual(await layerStyle(),moving);
          await page.click('#undo');
        }
        await page.waitForFunction(()=>document.body.dataset.frame==='120');
        assert.deepEqual(await layerStyle(),initial);
      }
      await layer('sea');
      await page.evaluate(()=>{
        const input=document.querySelector('#panel').shadowRoot.querySelector('[data-field=volume]');
        input.value='0';
        input.dispatchEvent(new Event('change',{bubbles:true}));
      });
      await page.waitForFunction(()=>!document.querySelector('#save').disabled);
      await page.evaluate(()=>{
        document.querySelector('#agent-layers').shadowRoot.querySelector('.row[data-id="sea"] button[aria-label="独显图层"]').click();
      });
      assert.equal(await page.evaluate(()=>document.querySelector('#agent-layers').shadowRoot
        .querySelector('.row[data-id="sea"] button[aria-label="取消独显"]')?.getAttribute('aria-pressed')),'true');
      await page.click('#play');
      await page.waitForFunction(()=>window.vidbricks.playback().frame>=127,{timeout:6000});
      assert.equal(await page.evaluate(()=>window.measure()),0);
      await page.click('#play');
      await page.evaluate(()=>window.vidbricks.seek(120));
      save('draftMuteAndSolo',true);
      await page.click('#export');
      assert.equal(await page.$eval('#exportSource',n=>n.value),'save');
      await page.select('#exportSource','saved');
      await shot('export');
      await page.click('#render');
      await page.waitForFunction(()=>document.querySelector('#delivery progress').value>1);
      await page.click('#export');
      await shot('progress');
      await page.click('#cancelExport');
      await page.waitForFunction(()=>document.querySelector('#delivery output').textContent.includes('已取消'));
      assert.deepEqual(fresh(),[]);
      save('cancel',true);
      await page.click('#render'); // Reopen settings after cancellation.
      await page.select('#exportSource','saved');
      await page.select('#format','png');
      await page.click('#render');
      await page.waitForFunction(()=>document.querySelector('#delivery output').textContent.includes('已保存至'));
      assert(fresh()[0].endsWith('-f120.png'));
      save('still',fresh()[0]);
      await page.click('#export');
      await page.click('#render');
      await page.select('#exportSource','saved');
      await page.select('#format','mp4');
      await page.click('#render');
      await page.waitForFunction(()=>document.querySelector('#delivery output').textContent.includes('已保存至'),{timeout:90000});
      await page.click('#export');
      await shot('done');
      const mp4=fresh().find(n=>n.endsWith('.mp4'));
      assert.equal(fresh().length,2);
      const pcm=file=>execFileSync('ffmpeg',['-v','error','-i',file,'-map','0:a','-f','s16le','pipe:1'],{maxBuffer:4e6});
      assert(pcm(path.join(dest,mp4)).equals(pcm(path.join(out,'tide.mp4'))));
      save('mp4',mp4);
      assert.deepEqual(errors,[]);
      save('passed',true);
    } catch(err) {
      console.log(errors,await page.evaluate(()=>[document.querySelector('#notice')?.textContent,document.querySelector('output')?.textContent]));
      await shot('failure');throw err;
    }
  });
} finally {server.close();}
