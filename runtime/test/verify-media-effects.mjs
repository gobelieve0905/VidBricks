// Offline regression. Exercise normal JSX, isolated generated JSX, Canvas and
// a drawing which ignores its asset. Never open or write the user's project.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {hotfixStore} from '../hotfix.mjs';
import {startEditor} from '../editor.mjs';
import {prepare,still} from '../host.mjs';
import {withPage} from '../../scripts/render/browser.mjs';
import {windowsEncoder} from '../../scripts/render/prepare.mjs';
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'vb-dynamic-image-'));
const encoder=process.platform==='win32'?windowsEncoder().executable:'ffmpeg';
try{
  const clip=path.join(temp,'motion.webm');
  execFileSync(encoder,['-v','error','-f','lavfi','-i','testsrc2=s=140x100:r=30:d=1','-c:v','libvpx','-deadline','realtime',clip]);
  for(const type of ['jsx','ignore','canvas','isolated']){
    const directory=path.join(temp,type);
    fs.cpSync(path.resolve(import.meta.dirname,'../../starter'),directory,{recursive:true,filter:file=>path.basename(file)!=='.vidbricks'});
    const file=path.join(directory,'vidbricks-project.json');
    const m=JSON.parse(fs.readFileSync(file));
    const layer=m.compositions[0].objects.find(n=>n.id==='scene:artwork');
    layer.component='Masked';
    m.componentVersions.Masked=1;
    m.components.push({name:'Masked',version:1,props:{},content:{asset:{type:'image',label:'Image',editable:true}},
      ...(type==='canvas'?{renderer:'canvas'}:{})});
    const paint=type==='canvas'?`async ({layers,assetUrl})=>{
      const image=new Image(); image.src=assetUrl(layers[0].asset);await image.decode();
      return {draw(c){const ctx=c.getContext('2d');ctx.filter='blur(2px)';ctx.drawImage(image,265,97,110,84);}};
    }`:`({assetUrl,width,height})=><div style={{borderRadius:17,filter:'blur(2px)',overflow:'hidden'}}><img width={width} height={height} src={${type==='ignore'?"'/assets/artwork/night.svg'":'assetUrl'}}/></div>`;
    const source=fs.readFileSync(path.join(directory,m.art),'utf8').replace('export default {Ribbon};',
      'const Masked='+paint+';'+(type==='jsx'?'Masked.scalableMedia=true;':'')+'export default {Ribbon,Masked};');
    if(type==='isolated'){
      m.art='src/ai-'+'a'.repeat(32)+'/index.tsx';
      fs.mkdirSync(path.dirname(path.join(directory,m.art)));
      fs.cpSync(path.join(directory,'src/components'),path.join(path.dirname(path.join(directory,m.art)),'components'),{recursive:true});
    }
    fs.writeFileSync(path.join(directory,m.art),source);
    fs.writeFileSync(file,JSON.stringify(m));
    const editor=await startEditor({directory,hotfixes:hotfixStore({home:temp})});
    try{
      await withPage({script:'window.seekFrame=async()=>{}',job:{scene:{width:1470,height:850}}},async({page})=>{
        page.setDefaultTimeout(15000);
        await page.goto(editor.url);await page.waitForFunction(()=>window.vidbricks);
        await page.click('[data-filter=assets]');
        await (await page.$('#importFiles')).uploadFile(clip);
        await page.waitForSelector('#assets [data-path$="motion.webm"]');
        await page.evaluate(()=>{
          const dataTransfer=new DataTransfer();
          const send=(node,type)=>node.dispatchEvent(new DragEvent(type,{dataTransfer,bubbles:true,cancelable:true,composed:true}));
          send(document.querySelector('#assets [data-path$="motion.webm"]'),'dragstart');
          const track=document.querySelector('#agent-layers').shadowRoot.querySelector('[data-id="scene:artwork"] .track');
          send(track,'dragover');send(track,'drop');
        });
        const button='#replaceTrack footer button.primary';
        if(type==='ignore'){
          await page.waitForFunction(()=>document.querySelector('#replaceTrack')?.innerText.includes('组件未使用动态图片'));
          assert(await page.$eval(button,b=>b.disabled));
          assert.equal(fs.readFileSync(file,'utf8'),JSON.stringify(m));
          return;
        }
        await page.waitForSelector(button+':enabled');
        await page.click(button);
        await page.evaluate(()=>window.vidbricks.seek(12));
        if(type==='jsx'){
          const img='#art [data-layer="scene:artwork"] img[src^="blob:"]';
          await page.waitForSelector(img);
          const pixels=at=>page.evaluate(async(selector,t)=>{
            await window.vidbricks.seek(t);
            const image=document.querySelector(selector),canvas=document.createElement('canvas');
            canvas.width=32;canvas.height=24;
            canvas.getContext('2d').drawImage(image,0,0,32,24);
            return canvas.toDataURL();
          },img,at);
          const first=await pixels(3);
          const size=await page.evaluate(async selector=>{
            const menu=document.querySelector('#previewQuality');
            menu.value='0.5';menu.dispatchEvent(new Event('change'));
            const studio=window.vidbricks;
            const sample=()=>new Promise(resolve=>requestAnimationFrame(resolve));
            const started=performance.now();
            await studio.play();
            while(!(Number(document.body.dataset.frame)>3)){
              if(!studio.playback().playing||performance.now()-started>5000)throw Error('未看到播放帧 '+document.querySelector('#notice').textContent+' '+JSON.stringify(studio.playback()));
              await sample();
            }
            const scaled=document.querySelector(selector).naturalWidth;
            studio.pause();
            do{
              if(performance.now()-started>6000)throw Error('暂停后未恢复');
              await sample();
            }while(document.body.dataset.frame!==String(studio.playback().frame));
            return [scaled,document.querySelector(selector).naturalWidth];
          },img);
          assert.deepEqual(size,[55,110]);
          assert.notEqual(first,await pixels(23));
          assert.equal(first,await pixels(3));
          assert.equal(await pixels(40),await pixels(62));
          assert.deepEqual(await page.$eval(img,n=>[n.parentNode.style.filter,n.parentNode.style.borderRadius]),['blur(2px)','17px']);
        }
        await page.click('#save');await page.waitForFunction(()=>document.querySelector('#status').textContent==='已保存');
      });
    }finally{await editor.close();}
    if(type!=='ignore'){
      const preview=await prepare({directory}),output=await prepare({directory,mode:'export'});
      const a=await still(preview,12);
      assert(a.equals(await still(output,12)));
    }
    console.log('PASS',type);
  }
}finally{fs.rmSync(temp,{recursive:true,force:true});}
