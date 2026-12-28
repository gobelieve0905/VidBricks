import './offline-environment.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {PNG} from 'pngjs';
import {wave} from '../../scripts/render/pcm.mjs';
import {withPage} from '../../scripts/render/browser.mjs';
import {startEditor} from '../editor.mjs';

const root=process.env.VIDBRICKS_HOME,directory=path.join(root,'project');
fs.cpSync('starter',directory,{recursive:true,filter:p=>path.basename(p)!=='.vidbricks'});
const poster=path.join(root,'Summer-exhibition-portrait-with-a-long-caption-and-venue-information.png');
const art=new PNG({width:360,height:1080});
for(let y=0;y<art.height;y++)for(let x=0;x<art.width;x++){
  const circle=(x-180)**2+(y-260)**2<130**2;
  const line=y>540&&y<830&&y%58<16&&x>60&&x<300;
  art.data.writeUInt32BE(circle?0xe67758ff:line?0xf7e2bcff:y<960?0x205758ff:0,4*(y*art.width+x));
}
fs.writeFileSync(poster,PNG.sync.write(art));
const sound=path.join(root,'silence.wav');
fs.writeFileSync(sound,wave(new Int16Array(24000)));
const editor=await startEditor({directory,hotfixes:{current:()=>undefined}});
try{
  await withPage({script:'window.seekFrame=()=>{}',job:{scene:{width:1440,height:900}}},async({page})=>{
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    if(process.env.VB_TEST_LANGUAGE==='en')
      await page.evaluateOnNewDocument(()=>sessionStorage.setItem('vidbricks.language.editor','en'));
    page.setDefaultTimeout(18000);
    const snap=async name=>{
      if(process.env.VB_SCREENSHOTS)await page.screenshot({path:path.join(process.env.VB_SCREENSHOTS,name+'.png')});
    };
    await page.goto(editor.url);
    await page.waitForFunction(()=>window.vidbricks&&document.querySelector('#assets button'));
    await page.click('[data-filter=assets]');
    await (await page.$('#importFiles')).uploadFile(poster,sound);
    const photo='#assets [data-path$=".png"]',audio='#assets [data-path$=".wav"]';
    await page.waitForSelector(photo);await page.waitForSelector(audio);
    const count=()=>page.evaluate(()=>window.vidbricks.sequences().filter(n=>!n.removed).length);
    const before=await count();
    const close=async()=>{
      await page.keyboard.press('Escape');
      await page.waitForFunction(()=>!document.querySelector('#preview[open],#media>*'));
    };
    const picture=async()=>{
      // PNG dimensions may be available before the load event enables zoom.
      await page.waitForSelector('#preview[open] [data-zoom="actual"]:enabled');
      return page.$eval('#media img',img=>{
        const r=img.getBoundingClientRect();
        return {width:r.width,height:r.height,native:[img.naturalWidth,img.naturalHeight],ratio:img.naturalWidth/img.naturalHeight,
          zoom:document.querySelector('#preview .imageZoom output').textContent};
      });
    };
    await page.focus(photo);await page.keyboard.press('Space');
    const natural=await picture();
    await snap('library-portrait');
    assert(Math.abs(natural.width-natural.height*natural.ratio)<1,JSON.stringify(natural));
    assert(await page.$eval('#targets',n=>n.dispatchEvent(new KeyboardEvent('keydown',{key:'1',bubbles:true,cancelable:true}))));
    assert.equal((await picture()).width,natural.width);
    await page.keyboard.press('1');
    assert.equal((await picture()).height,1080);
    await page.keyboard.press('0');
    await page.setViewport({width:640,height:480});
    await snap('library-compact');
    assert(await page.$eval('#preview',box=>[box,box.querySelector('header'),box.querySelector('#media'),box.querySelector('#replace')]
      .every(node=>node.scrollWidth<=node.clientWidth&&node.scrollHeight<=node.clientHeight)));
    await page.setViewport({width:1440,height:900});
    await close();
    assert(await page.$eval(photo,n=>document.activeElement===n));
    await page.click(audio,{count:2});
    await page.waitForFunction(()=>document.querySelector('#media audio[controls]')?.readyState>=1);
    assert.equal(await page.$('#preview .imageZoom'),null);
    const player=await page.$('#media audio');
    await player.evaluate(n=>n.play());
    await close();
    assert(await player.evaluate(n=>n.paused&&!n.hasAttribute('src')));
    await player.dispose();
    await page.click('#assets [data-path="artwork/night.svg"]',{count:2});
    const landscape=await picture();
    await snap('library-landscape');
    // Intrinsic SVG dimensions reported by Chromium are rounded to whole pixels.
    const svg=fs.readFileSync(path.join(directory,'public/artwork/night.svg'),'utf8');
    const [,,w,h]=svg.match(/viewBox="([^"]+)"/)[1].split(/\s+/).map(Number);
    assert(Math.abs(landscape.width-landscape.height*w/h)<1,JSON.stringify(landscape));
    if(landscape.width>landscape.native[0]){
      await page.click('#preview [data-zoom="out"]');
      assert((await picture()).width<landscape.width);
      await page.keyboard.press('0');
      assert.equal((await picture()).width,landscape.width);
    }
    assert.equal(await page.$$eval('#preview .imageZoom',nodes=>nodes.length),1);
    await close();
    assert.equal(await count(),before);
    await page.click(photo,{count:2});
    const reopened=await picture();
    assert.deepEqual(reopened,natural);
    // The asset list retains focus differently across Chromium runners after
    // reopening the dialog. Focus the preview surface before sending a zoom
    // key so the dialog's native keyboard handler receives it everywhere.
    await page.focus('#media');
    await page.keyboard.press('=');
    await page.waitForFunction(expected=>{
      const image=document.querySelector('#media img');
      return image&&Math.abs(image.getBoundingClientRect().width-expected)<.5;
    },{},reopened.width*1.5);
    const enlarged=await picture();
    assert(Math.abs(enlarged.width/natural.width-1.5)<.01,JSON.stringify({natural,enlarged}));
    await page.$eval('#media img',img=>{
      const {x,y}=img.getBoundingClientRect();
      img.dispatchEvent(new WheelEvent('wheel',{clientX:x+80,clientY:y+220,ctrlKey:true,deltaY:-20,cancelable:true,bubbles:true}));
    });
    const pinched=await picture();
    assert(Math.abs(pinched.width/natural.width-1.5*Math.exp(.2))<.01,JSON.stringify({natural,enlarged,pinched}));
    await page.click('#addAsset');
    await page.waitForFunction(n=>window.vidbricks.sequences().filter(row=>!row.removed).length===n,{},before+1);
    await page.click('#undo');
    assert.equal(await count(),before);
    assert.deepEqual(errors,[]);
    console.log('PASS library preview aspect, zoom, focus, audio, repeated opens, insertion and undo');
  });
}finally{await editor.close();}
