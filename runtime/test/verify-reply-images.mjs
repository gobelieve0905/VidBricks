// Send native reply blocks through real editor jobs, history and browser controls.
import './offline-environment.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {startEditor} from '../editor.mjs';
import {history} from '../assistant.mjs';
import {withPage} from '../../scripts/render/browser.mjs';
import {linkAgent} from '../../src/agent-catalog.mjs';

const root=process.env.VIDBRICKS_HOME,directory=path.join(root,'fixture'),log=path.join(root,'events');
fs.cpSync('starter',directory,{recursive:true,filter:p=>path.basename(p)!=='.vidbricks'});
const media=()=>fs.readdirSync(path.join(directory,'public'),{recursive:true}).sort();
const original=media(),downloads=path.join(root,'downloads');
fs.mkdirSync(downloads);
const reply=images=>fs.writeFileSync(log+'.images',JSON.stringify(images));
reply([]);
for(const [id,protocol,mode] of [['gallery','claude','--capture-only'],['photo','acp','--images-only']]){
  linkAgent({id,name:id,protocol,command:process.execPath,
    args:[path.resolve('test/native-client-fixture.mjs'),protocol,log,'--reply-images','--capture-input',mode]});
}
const sent=()=>fs.readFileSync(log,'utf8').trim().split('\n').map(JSON.parse)
  .filter(e=>e.method==='user').map(e=>e.params.message.content);
const editor=await startEditor({directory,hotfixes:{current:()=>undefined}});
try{
  await withPage({script:'window.seekFrame=async()=>{}',job:{scene:{width:1440,height:900}}},async({page})=>{
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    page.setDefaultTimeout(20000);
    const snap=async name=>{
      if(process.env.VB_SCREENSHOTS)await page.screenshot({path:path.join(process.env.VB_SCREENSHOTS,name+'.png')});
    };
    const session=await page.createCDPSession();
    await session.send('Page.setDownloadBehavior',{behavior:'allow',downloadPath:downloads});
    async function choose(id){
      await page.waitForSelector('#agentPicker:enabled option[value="'+id+'"]');
      await page.select('#agentPicker',id);
      await page.waitForFunction(id=>document.querySelector('#agentPicker:enabled')?.value===id&&
        !document.querySelector('#aiModel[aria-busy=true]'),{},id);
    }
    const fill=text=>page.$eval('#aiPrompt',(n,t)=>{n.value=t;n.dispatchEvent(new Event('input'));},text);
    const done=n=>page.waitForFunction(n=>document.querySelectorAll('.aiLog article').length===n&&
      !document.querySelector('#aiMode').disabled,{},n);
    const loaded=n=>page.waitForFunction(n=>{
      const images=[...document.querySelectorAll('.replyGrid img')];
      return images.length===n&&images.every(i=>i.naturalWidth);
    },{},n);
    try{
      if(process.env.VB_TEST_LANGUAGE==='en'){
        await page.evaluateOnNewDocument(()=>sessionStorage.setItem('vidbricks.language.editor','en'));
      }
      await page.goto(editor.url);await page.waitForFunction(()=>window.vidbricks);await page.click('#assistant');
      await choose('gallery');
      const images=await page.evaluate(()=>{
        const canvas=document.createElement('canvas'),ctx=canvas.getContext('2d');
        const image=mimeType=>({type:'image',mimeType,data:canvas.toDataURL(mimeType).split(',')[1]});
        canvas.width=960;canvas.height=420;
        ctx.fillStyle='#16354e';ctx.fillRect(0,0,960,420);
        ctx.font='bold 40px sans-serif';ctx.fillStyle='#edf6fa';ctx.fillText('Monthly visitors',60,80);
        ctx.strokeStyle='#4c667a';ctx.lineWidth=2;
        for(let y=120;y<400;y+=60){ctx.beginPath();ctx.moveTo(60,y);ctx.lineTo(900,y);ctx.stroke();}
        ctx.beginPath();ctx.strokeStyle='#81e5cb';ctx.lineWidth=11;
        [300,250,270,190,220,140].forEach((y,i)=>ctx.lineTo(60+168*i,y));ctx.stroke();
        const chart=image('image/png');
        canvas.width=540;canvas.height=960;
        ctx.fillStyle='#f7e8ce';ctx.fillRect(0,0,540,960);
        ctx.font='bold 64px sans-serif';ctx.fillStyle='#244d47';ctx.fillText('ALPINE',60,140);
        ctx.fillStyle='#e2774e';ctx.beginPath();ctx.arc(340,392,103,0,Math.PI*2);ctx.fill();
        for(const [color,x,y] of [['#6c9581',160,335],['#214e49',424,470]]){
          ctx.fillStyle=color;ctx.beginPath();ctx.moveTo(-140,960);ctx.lineTo(x,y);ctx.lineTo(820,960);ctx.fill();
        }
        return [chart,image('image/webp')];
      });
      reply(images);
      const request='把图表和旅行海报发给我，先别加到工程里。';
      await fill(request);await page.click('#aiRequest');await done(1);await loaded(2);
      const chat=await page.$eval('#aiSession',n=>n.value);
      assert.equal(sent().length,1);
      assert.equal(sent()[0].length,1);
      assert.ok(sent()[0][0].text.startsWith(request));
      assert.equal(history(directory).at(-1).imageReply.count,2);
      assert.deepEqual(media(),original);
      for(const {data} of images)assert(!JSON.stringify(history(directory)).includes(data));
      await page.$$eval('.replyGrid img',nodes=>Promise.all(nodes.map(img=>img.decode())));
      await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
      await snap('reply-inline');
      assert.deepEqual(await page.$$eval('.replyGrid img',nodes=>nodes.map(img=>{
        const b=img.parentElement.getBoundingClientRect(),r=img.getBoundingClientRect();
        return [img.naturalWidth,img.naturalHeight,r.width<=b.width+1&&r.height<=b.height+1];
      })),[[960,420,true],[540,960,true]]);
      await page.click('#aiSheet .close');await page.click('#assistant');await loaded(2);
      const draft='以竖图为参考，保留原配色。';
      await fill(draft);
      await page.focus('.replyGrid button');await page.keyboard.press('Enter');
      await page.waitForSelector('#chatDownloadImage:enabled');
      await page.keyboard.press('ArrowRight');
      await page.waitForFunction(()=>document.querySelector('#chatImagePreview img')?.naturalHeight===960&&
        document.querySelector('#chatDownloadImage:enabled'));
      await snap('reply-preview');
      await page.setViewport({width:380,height:560,deviceScaleFactor:2});
      await snap('reply-narrow');
      assert(await page.$eval('#chatImagePreview',box=>[box,box.querySelector('header'),box.querySelector('footer')]
        .every(n=>n.scrollWidth===n.clientWidth)&&box.querySelector('img').height>100));
      await page.setViewport({width:640,height:480});
      await snap('reply-compact');
      const bounded=await page.$eval('#chatImagePreview',box=>[box,box.querySelector('footer'),box.querySelector('.dialogBody')]
        .map(n=>[n.scrollWidth-n.clientWidth,n.scrollHeight-n.clientHeight]));
      assert.deepEqual(bounded,[[0,0],[0,0],[0,0]]);
      const view=()=>page.$eval('#chatImagePreview .dialogBody',region=>{
        const bounds=region.getBoundingClientRect(),image=region.querySelector('img').getBoundingClientRect();
        return {width:image.width,height:image.height,x:bounds.x+bounds.width/2,y:bounds.y+bounds.height/2,
          left:region.scrollLeft,top:region.scrollTop,visible:image.width<=bounds.width&&image.height<=bounds.height};
      });
      assert((await view()).visible);
      await page.keyboard.press('1');
      const actual=await view();
      assert.equal(actual.height,960);
      assert.equal(actual.width,540);
      assert(actual.top>0);
      await page.click('#chatImagePreview [data-zoom="in"]');
      const zoomed=await view();
      assert(zoomed.width>actual.width&&zoomed.left>0);
      await page.mouse.move(zoomed.x,zoomed.y);
      await page.mouse.down();
      await page.mouse.move(zoomed.x+48,zoomed.y-39,{steps:4});
      await page.mouse.up();
      const dragged=await view();
      assert(Math.abs(zoomed.left-dragged.left-48)<2&&Math.abs(dragged.top-zoomed.top-39)<2);
      await snap('reply-zoomed');
      await page.keyboard.down('Shift');await page.keyboard.press('ArrowRight');await page.keyboard.up('Shift');
      assert((await view()).left>dragged.left);
      const anchor=await page.$eval('#chatImagePreview img',img=>{
        const r=img.parentNode.getBoundingClientRect(),clientX=Math.round(r.x+r.width*.59),clientY=Math.round(r.y+r.height*.3);
        const wheel=ctrlKey=>img.dispatchEvent(new WheelEvent('wheel',{bubbles:true,cancelable:true,ctrlKey,clientX,clientY,deltaY:-20}));
        const point=()=>{
          const rect=img.getBoundingClientRect();
          return [(clientX-rect.x)/rect.width*img.naturalWidth,(clientY-rect.y)/rect.height*img.naturalHeight];
        };
        return {before:point(),scroll:wheel(false),zoom:wheel(true),after:point()};
      });
      assert(anchor.scroll&&!anchor.zoom);
      assert((await view()).width>zoomed.width);
      assert(anchor.before.every((value,index)=>Math.abs(value-anchor.after[index])<1));
      await page.keyboard.press('ArrowLeft');
      await page.waitForSelector('#chatDownloadImage:enabled');
      assert((await view()).visible);
      assert.equal((await view()).left,0);
      await page.click('#chatImagePreview [data-zoom="actual"]');
      assert.equal((await view()).width,960);
      await page.keyboard.press('ArrowRight');
      await page.waitForSelector('#chatDownloadImage:enabled');
      assert((await view()).visible);
      await page.$eval('#chatImagePreview',box=>{
        for(const key of ['ArrowLeft','ArrowRight'])box.dispatchEvent(new KeyboardEvent('keydown',{key,bubbles:true}));
      });
      await page.waitForSelector('#chatDownloadImage:enabled');
      assert.equal(await page.$eval('#chatImagePreview img',img=>img.naturalHeight),960);
      await page.setViewport({width:1440,height:900});
      await page.click('#chatDownloadImage');
      const file=()=>fs.readdirSync(downloads).find(name=>name.endsWith('.webp'));
      for(let i=0;i<200&&!file();i++)await delay(50);
      assert.ok(file(),'download did not finish');
      assert.ok(fs.readFileSync(path.join(downloads,file())).toString('base64')===images[1].data);
      await page.click('#chatAttachReply');await page.waitForSelector('.chatImages img[src]');
      assert.equal(await page.$eval('#aiPrompt',n=>n.value),draft);
      assert.equal(sent().length,1);
      assert.deepEqual(media(),original);
      reply([]);
      await page.click('#aiRequest');await done(2);
      assert.equal(sent().length,2);
      assert.equal(sent()[1].length,2);
      assert.ok(sent()[1][1].source.data===images[1].data);
      assert.ok(!sent()[1][0].text.includes(images[0].data));
      await page.click('#aiNewChat');await choose('photo');await loaded(0);
      reply([images[1],{type:'image',mimeType:'image/png',data:'broken'}]);
      await fill('Only the poster, please.');await page.click('#aiRequest');await done(1);await loaded(1);
      assert.equal(history(directory).at(-1).imageReply.count,2);
      assert.equal(await page.$eval('.aiLog .aiAnswer',n=>n.innerText),
        process.env.VB_TEST_LANGUAGE==='en'?'Image reply':'图片回复');
      assert.match(await page.$eval('.replyGrid .replyInfo',n=>n.textContent),/损坏|Damaged/);
      assert.equal(await page.$eval('.replyGrid img',n=>n.naturalWidth),540);
      assert.deepEqual(media(),original);
      const savedChat='.chatRow[data-session="'+chat+'"]';
      await page.waitForSelector(savedChat,{visible:true});
      await page.click(savedChat);await loaded(2);
      await page.click('.replyGrid button');await page.waitForSelector('#chatImportImage:enabled');
      await page.click('#chatImportImage');
      await page.waitForFunction(()=>document.querySelector('#aiPrompt').value.includes('@【'));
      const imported=media().find(p=>p.endsWith('.png')&&!original.includes(p));
      assert.ok(imported);
      assert.ok(fs.readFileSync(path.join(directory,'public',imported)).toString('base64')===images[0].data);
      assert.equal(sent().length,2);
      for(const {data} of images)assert(!JSON.stringify(history(directory)).includes(data));
      await page.click('.chatFork');
      await page.waitForFunction(chat=>document.querySelector('#aiSession')?.value!==chat&&
        document.querySelector('.aiLog article .replyInfo'),{},chat);
      await loaded(0);
      const url=new URL(editor.url);url.searchParams.set('chat',chat);
      await page.goto(url.href);await page.waitForFunction(()=>window.vidbricks);
      if(!await page.$('#aiPrompt'))await page.click('#assistant');
      await page.waitForSelector('.aiLog article .replyInfo');await loaded(0);
      assert.match(await page.$eval('.aiLog article .replyInfo',n=>n.textContent),/2/);
      assert.deepEqual(errors,[]);
      console.log('PASS · reply images, isolation, download, attach, import, damaged blocks and reload');
    }catch(error){
      await snap('reply-failed');
      console.error(errors,await page.evaluate(()=>document.querySelector('#aiSheet')?.innerText.slice(-580)));
      throw error;
    }
  });
}finally{await editor.close();}
