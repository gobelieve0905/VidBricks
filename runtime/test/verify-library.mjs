import assert from 'node:assert/strict';
import {checkImeKeys} from './ime-keys.mjs';
import fs from 'node:fs';
import {execFileSync} from 'node:child_process';
import path from 'node:path';
import os from 'node:os';
import {hotfixStore} from '../hotfix.mjs';
import {prepare,still} from '../host.mjs';
import {PNG} from 'pngjs';
import {startEditor} from '../editor.mjs';
import {withPage} from '../../scripts/render/browser.mjs';

const out=fs.mkdtempSync(path.join(os.tmpdir(),'vb-library-'));
const directory=path.join(out,'fixture');
const game=process.argv[2];
fs.cpSync(game||path.resolve(import.meta.dirname,'../../starter'),directory,{recursive:true,filter:file=>path.basename(file)!=='.vidbricks'});
const file=path.join(directory,'vidbricks-project.json');
const manifest=JSON.parse(fs.readFileSync(file));
if(!game){
  manifest.resources={version:1,assets:{'artwork/sunrise.svg':{name:'日出插画',tags:['晨曦'],folder:'插画/背景'}},
    components:{Tile:{name:'方块卡片',category:'装饰'}}};
  manifest.compositions[0].shots=[{from:0,to:45,name:'开始'},{from:45,to:90,name:'结束'}];
  fs.writeFileSync(file,JSON.stringify(manifest));
}
const editor=await startEditor({directory,hotfixes:hotfixStore({home:out})});
console.log(out);
try{
  await withPage({script:'window.seekFrame=async()=>{}',job:{scene:{width:1470,height:850}}},async({page})=>{
    const errors=[];
    if(process.env.VB_TEST_PLATFORM)await page.evaluateOnNewDocument(platform=>{
      Object.defineProperty(navigator,'platform',{value:platform});
    },process.env.VB_TEST_PLATFORM);
    page.on('pageerror',e=>{errors.push(e.message);console.error(e.message);});
    page.on('dialog',d=>d.type()==='prompt'?d.accept('背景图'):d.accept());
    page.setDefaultTimeout(12000);
    const shot=name=>page.screenshot({path:path.join(out,name+'.png')});
    const value=sel=>page.$eval(sel,n=>n.value);
    const selection=()=>page.evaluate(()=>window.vidbricks.selection());
    const count=sel=>page.$$eval(sel,n=>n.length);
    const click=sel=>page.click(sel);
    const ready=()=>page.waitForFunction(()=>window.vidbricks&&document.querySelector('#assets button'));
    const drag=(src,target)=>page.evaluate((a,b)=>{
      const dataTransfer=new DataTransfer();
      for(const [selector,name] of [[a,'dragstart'],[b,'dragover'],[b,'drop'],[a,'dragend']]){
        document.querySelector(selector)?.dispatchEvent(new DragEvent(name,{dataTransfer,bubbles:true,cancelable:true}));
      }
    },src,target);
    try{
      await page.goto(editor.url);await ready();
      assert.equal(await count('#filters [data-filter]'),7);
      const nav=await page.evaluate(()=>{
        const rail=document.querySelector('#library > #rail');
        const online=rail.querySelector('#openOnline');
        return {height:rail.offsetHeight,online:online.offsetWidth,overflow:rail.scrollWidth-rail.clientWidth};
      });
      assert(nav.height<=72&&nav.online<=100&&nav.overflow<=1,JSON.stringify(nav));
      await shot('media');
      const key=game?'LetterBubble':'Tile';
      const part='#components [data-component="'+key+'"]';
      await click('[data-filter=components]');
      if(game)await page.waitForSelector('#components canvas');
      await shot('parts');
      await click(part);
      assert.deepEqual(await selection(),[]);
      const n=await count('#libraryInfo [data-instance]');
      console.log('instances',n);
      assert.equal(n,game?await page.evaluate(()=>window.vidbricks.sequences().filter(n=>!n.removed&&n.component==='LetterBubble').length):2);
      await click('#libraryInfo [data-instance]');
      assert.equal((await selection()).length,1);
      await shot('instances');
      await click('#detachParts');
      await page.select('#partsDock','float');
      await page.select('#partsDock','right');
      await click(part);await shot('split');
      if(game){
        assert.equal(manifest.compositions[0].objects.length,643);
        assert(n>=254);
        assert.equal(await count('#hits .related'),0);
        console.log('thumbnails',await count('#components canvas'));
      }else{
        await click('#partsInfo .resourceTools button:nth-child(2)');
        assert.match(await value('#aiPrompt'),/@【组件 · 方块卡片】/);
        if(!await page.$eval('#library',n=>n.offsetWidth))await click('#unfold');
        await drag('#assets button','#aiPrompt');
        assert.match(await value('#aiPrompt'),/@【素材 · 日出插画】/);
        await click('#assistant');await click('#joinParts');await click('[data-filter=assets]');
        await page.type('#find','晨曦');
        await checkImeKeys(page,'#find',['Escape']);
        assert.equal(await count('#assets button'),1);
        await page.keyboard.press('Escape');await page.keyboard.press('Escape');
        await click('#assets button:nth-child(2)');
        await shot('remove');
        await click('#libraryInfo [data-remove-media]');
        assert.equal(await count('#assets button'),1);
        await click('#save');await page.waitForFunction(()=>document.querySelector('#status').textContent==='已保存');
        await page.reload();await ready();
        assert.equal(await count('#assets button'),1);
        const saved=JSON.parse(fs.readFileSync(file));
        assert.equal(saved.resources.assets['artwork/night.svg'].removed,true);
        fs.writeFileSync(file,JSON.stringify(manifest));
        await page.reload();await ready();
        await click('#assets button:nth-child(2)');await click('#libraryInfo [data-remove-media]');
        await click('#undo');
        assert.equal(await count('#assets button'),2);
        await click('#assets button');await page.keyboard.press('Space');
        assert(await page.$eval('#preview',n=>n.open));await page.keyboard.press('Escape');
        await click('#assets button');
        await page.keyboard.down('Shift');await click('#assets button:nth-child(2)');await page.keyboard.up('Shift');
        assert.equal(await count('#assets [aria-pressed=true]'),2);
        await page.click('#assets button',{button:'right'});
        await click('.resourceMenu:popover-open .resourceTools button:last-child');
        await page.select('#folderFilter','背景图');
        assert.equal(await count('#assets button'),2);
        await click('#assets button');
        await page.select('#libraryInfo select','artwork/night.svg');
        await click('#libraryInfo select + button');
        const src=at=>page.evaluate(async f=>{await window.vidbricks.seek(f);return document.querySelector('#art img').getAttribute('src');},at);
        assert.match(await src(12),/night/);assert.match(await src(62),/sunrise/);
        await shot('shot');
        await page.evaluate(()=>{
          const root=document.querySelector('#agent-layers').shadowRoot;
          root.querySelector('[data-id="scene:artwork"]').dispatchEvent(new MouseEvent('contextmenu',{bubbles:true}));
          root.querySelector('.layerMenu button').click();
        });
        await page.select('#replaceTrack select','artwork/night.svg');
        await click('#replaceTrack footer button:last-child');
        assert.match(await src(62),/night/);
        await click('#undo');assert.match(await src(62),/sunrise/);
        await click('#save');await page.waitForFunction(()=>document.querySelector('#status').textContent==='已保存');
        await page.reload();await ready();
        assert.equal(await value('#folderFilter'),'背景图');
        assert.equal(JSON.parse(fs.readFileSync(file)).resources.assets['artwork/night.svg'].folder,'背景图');
        assert.match(await src(12),/night/);assert.match(await src(62),/sunrise/);
        const dropTrack=external=>page.evaluate(external=>{
          const row=document.querySelector('#agent-layers').shadowRoot.querySelector('[data-id="scene:artwork"]');
          const dataTransfer=new DataTransfer();
          const send=(target,type)=>target.dispatchEvent(new DragEvent(type,{dataTransfer,bubbles:true,cancelable:true,composed:true}));
          if(external)dataTransfer.items.add(new File(['<svg xmlns="http://www.w3.org/2000/svg" width="50" height="50"><circle cx="25" cy="25" r="20"/></svg>'],'swap.svg',{type:'image/svg+xml'}));
          else send(document.querySelector('#assets button:nth-child(2)'),'dragstart');
          const bar=row.querySelector('.bar');
          send(bar,'dragover');
          const active=row.classList.contains('replaceTarget');
          send(bar,'drop');
          return active&&!row.classList.contains('replaceTarget');
        },external);
        const confirmSwap=async()=>{
          await page.waitForSelector('#replaceTrack[open] footer button.primary:enabled');
          await click('#replaceTrack[open] footer button.primary');
          await page.waitForSelector('#replaceTrack',{hidden:true});
        };
        assert(await dropTrack(false));
        assert.equal(await value('#replaceTrack select'),'artwork/night.svg');
        await click('#replaceTrack .close');await page.waitForSelector('#replaceTrack',{hidden:true});
        assert.match(await src(62),/sunrise/);
        assert(await dropTrack(false));
        await confirmSwap();
        assert.match(await src(62),/night/);
        await click('#undo');assert.match(await src(62),/sunrise/);
        assert(await dropTrack(true));
        await confirmSwap();
        await page.waitForFunction(()=>document.querySelector('#art img')?.src.includes('swap.svg'));
        assert.match(await src(62),/swap.svg/);
        await click('#undo');assert.match(await src(62),/sunrise/);
        await page.select('#folderFilter','背景图');
        await drag('#assets button:nth-child(2)','#hits [data-hit="scene:artwork"]');
        await confirmSwap();
        assert.match(await src(62),/night/);
        await click('#undo');assert.match(await src(62),/sunrise/);
        await click('#assets button');
        await click('#libraryInfo .resourceTools button[title="切换收藏"]');
        await click('[data-filter=favorites]');
        assert.equal(await count('#assets button'),1);
        await click('[data-filter=components]');await click(part);
        await click('#libraryInfo .resourceTools button:first-child');
        assert.equal(await count('#libraryInfo [data-instance]'),3);
        await click('#undo');
        assert.equal(await count('#libraryInfo [data-instance]'),2);
        await click('#libraryInfo [data-instance]');
        await click('#libraryInfo .usedBy button:last-child');
        assert.match(await value('#aiPrompt'),/@【图层 · /);
        await click('#assistant');
        await click('[data-filter=effects]');await page.$$eval('#effectPresets button',buttons=>buttons.find(b=>b.textContent==='淡入').click());
        assert.equal(await page.evaluate(()=>window.vidbricks.sequences()
          .find(n=>n.id===window.vidbricks.selection()[0]).animation.enter.type),'fadeIn');
        await click('#undo');await click('[data-filter=assets]');
        await click('#customRail');await click('.resourceMenu:popover-open div:nth-child(3) button:first-child');
        await page.keyboard.press('Escape');
        assert(await page.$eval('[data-filter=texts]',n=>n.hidden));
        await page.select('#libraryDock','float');
        await page.reload();await ready();
        assert(await page.$eval('[data-filter=texts]',n=>n.hidden));
        assert.equal(await value('#libraryDock'),'float');
        await click('#customRail');await click('.resourceMenu:popover-open > button');
        assert.equal(await value('#libraryDock'),'left');
        assert.equal(await count('#filters button[hidden]'),0);
        const clip=path.join(out,'swap.webm');
        execFileSync('ffmpeg',['-loglevel','error','-f','lavfi','-i','color=red:s=160x90:r=30:d=1','-c:v','libvpx-vp9',clip]);
        await (await page.$('#importFiles')).uploadFile(clip);
        const video='#assets [data-path$="swap.webm"]';
        await page.waitForSelector(video);
        await page.click(video,{count:2});
        await page.waitForFunction(()=>document.querySelector('#media video[controls]')?.readyState>=2);
        const playing=await page.$('#media video');
        await playing.evaluate(n=>n.play());
        await click('#preview form button');
        await page.waitForFunction(()=>!document.querySelector('#preview[open],#media video'));
        assert(await playing.evaluate(n=>n.paused&&!n.hasAttribute('src')));
        await playing.dispose();
        await page.evaluate(selector=>{
          const dataTransfer=new DataTransfer();
          const send=(node,type)=>node.dispatchEvent(new DragEvent(type,{dataTransfer,bubbles:true,cancelable:true,composed:true}));
          send(document.querySelector(selector),'dragstart');
          const track=document.querySelector('#agent-layers').shadowRoot.querySelector('[data-id="scene:artwork"] .track');
          send(track,'dragover');send(track,'drop');
        },video);
        await page.waitForSelector('#replaceTrack[open] video');
        await page.select('#replaceTrack [data-field=fit]','contain');
        await page.$eval('#replaceTrack [data-field=zoom]',i=>{i.value=125;i.dispatchEvent(new Event('input',{bubbles:true}));});
        assert.equal(await value('#replaceTrack [data-field=zoomY]'),'125');
        await page.$eval('#replaceTrack [data-field=x]',i=>{i.value=23;i.dispatchEvent(new Event('input',{bubbles:true}));});
        assert.deepEqual(await page.$eval('#replaceTrack video',v=>[v.style.objectPosition,v.style.transformOrigin]),
          ['23% 50%','23% 50%']);
        await click('#replaceTrack .dialogBody button');
        assert.equal(await value('#replaceTrack [data-field=zoomY]'),'100');
        await page.select('#replaceTrack [data-field=fit]','contain');
        await click('#replaceTrack [data-field=linked]');
        await page.$eval('#replaceTrack [data-field=zoom]',i=>{i.value=150;i.dispatchEvent(new Event('input',{bubbles:true}));});
        await confirmSwap();
        const checkVideo=async()=>{
          await page.evaluate(()=>window.vidbricks.seek(62));
          await page.waitForSelector('#art video');
          assert.deepEqual(await page.$eval('#art video',v=>[v.style.objectFit,v.style.transform,v.readyState>=2]),['contain','scale(1.5, 1)',true]);
        };
        await checkVideo();
        await click('#save');await page.waitForFunction(()=>document.querySelector('#status').textContent==='已保存');
        await page.reload();await ready();await checkVideo();
        const exported=await still(await prepare({directory,mode:'export'}),62);
        const preview=await still(await prepare({directory}),62);
        assert(PNG.sync.read(exported).data.equals(PNG.sync.read(preview).data));
        await page.evaluate(()=>{
          const root=document.querySelector('#agent-layers').shadowRoot;
          root.querySelector('[data-id="scene:artwork"]').dispatchEvent(new MouseEvent('contextmenu',{bubbles:true}));
          root.querySelector('.layerMenu button').click();
        });
        await page.select('#replaceTrack select','artwork/night.svg');
        await confirmSwap();
        assert.match(await src(62),/night/);
        await click('#undo');await checkVideo();
      }
      assert.deepEqual(errors,[]);console.log('PASS');
    }catch(err){await shot('failure');throw err;}
  });
}finally{await editor.close();fs.rmSync(out,{recursive:true,force:true});}
