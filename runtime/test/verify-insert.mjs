import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {hotfixStore} from '../hotfix.mjs';
import {startEditor} from '../editor.mjs';
import {prepare,still} from '../host.mjs';
import {demo} from './media-demo.mjs';
import {withPage} from '../../scripts/render/browser.mjs';
import {PNG} from 'pngjs';

const repo=path.resolve(import.meta.dirname,'../..');
const parent=path.join(repo,'qa/vidbricks-final');
fs.mkdirSync(parent,{recursive:true});
const out=path.join(parent,'insert-check');
fs.mkdirSync(out);
try{
const directory=path.join(out,'素材测试'),media=path.join(out,'输入');
console.log(out);
const from=path.resolve(process.argv[2]??path.join(repo,'starter'));
for (const f of ['public','src','vidbricks-project.json','vidbricks-refine.json'])
  if(fs.existsSync(path.join(from,f)))fs.cpSync(path.join(from,f),path.join(directory,f),{recursive:true});
demo(media);
const packageFile=path.join(directory,'vidbricks-project.json');
const before=JSON.parse(fs.readFileSync(packageFile));
const scene=before.compositions[0],frame=scene.duration===450?185:28;
const editor=await startEditor({directory,hotfixes:hotfixStore({home:out})});
const report={before:scene.objects.length,frame,errors:[]};
try {
  await withPage({script:'window.seekFrame=async()=>{}',job:{scene:{width:1500,height:960}}},async({page})=>{
    const ready=async()=>page.waitForFunction(()=>window.vidbricks&&document.body.dataset.frame===String(window.vidbricks.playback().frame));
    const length=()=>page.evaluate(()=>window.vidbricks.sequences().filter(n=>!n.removed).length);
    const selected=()=>page.evaluate(()=>window.vidbricks.selection()[0]);
    const sample=()=>page.evaluate(()=>{
      const id=window.vidbricks.selection()[0];
      const {name,component,pivot,from,to,audio}=window.vidbricks.sequences().find(n=>n.id===id);
      return {id,name,component,pivot,from,to,audio};
    });
    const seek=async frame=>{await page.evaluate(f=>window.vidbricks.seek(f),frame);await ready();};
    const count=async n=>page.waitForFunction(n=>window.vidbricks.sequences().filter(n=>!n.removed).length===n,{},n);
    const importFiles=async(...files)=>{
      const old=await page.$$eval('#assets button',nodes=>nodes.length);
      const picker=await page.$('#importFiles');
      await picker.uploadFile(...files);
      await page.waitForFunction(n=>document.querySelectorAll('#assets button').length===n,{},old+files.length);
    };
    async function drop(file,target,x,y) {
      const previous=await length();
      await page.evaluate(({file,target,x,y})=>{
        const card=[...document.querySelectorAll('#assets button')].find(n=>n.dataset.path===file);
        const dataTransfer=new DataTransfer();
        const event=(el,name,opt={})=>el.dispatchEvent(new DragEvent(name,{dataTransfer,bubbles:true,cancelable:true,composed:true,...opt}));
        event(card,'dragstart');
        const node=target==='timeline'?document.querySelector('#agent-layers').shadowRoot.querySelector('.ruler .track'):document.getElementById(target);
        const box=node.getBoundingClientRect();
        const at={clientX:box.left+x*box.width,clientY:box.top+y*box.height};
        event(node,'dragover',at);event(node,'drop',at);event(card,'dragend');
      },{file,target,x,y});
      await count(previous+1);await ready();return sample();
    }
    page.setDefaultTimeout(10000);
    page.on('pageerror',e=>report.errors.push(e.message));
    try {
      await page.goto(editor.url);await ready();
      const invalid=['broken.png','broken.mp4','broken.wav'].map(name=>path.join(out,name));
      for(const file of invalid)fs.writeFileSync(file,'invalid');
      await (await page.$('#importFiles')).uploadFile(...invalid);
      await page.waitForFunction(()=>document.querySelector('#importStatus').textContent.includes('失败 3'));
      await page.click('#importStatus button');
      const details=await page.$eval('#importReport',n=>n.innerText);
      for(const file of invalid){
        assert(details.includes(path.basename(file)));
        assert(!fs.existsSync(path.join(directory,'public/Media',path.basename(file))));
      }
      await page.keyboard.press('Escape');
      const img=path.join(directory,'public/artwork/night.svg');
      await importFiles(img,path.join(media,'public/sea.webm'),path.join(media,'public/bed.wav'));
      await (await page.$('#importFiles')).uploadFile(img);
      await page.waitForFunction(()=>document.body.textContent.includes('相同素材已复用'));
      await (await page.$('#importCopy')).uploadFile(img);
      await page.waitForSelector('#assets [data-path="Media/night (2).svg"]');
      const inventory=()=>page.$$eval('#assets button',cards=>cards.map(c=>c.dataset.path));
      assert((await inventory()).includes('Media/night (2).svg'));
      assert.equal(await length(),report.before);
      await page.reload();await ready();
      report.imported=(await inventory()).filter(file=>file.startsWith('Media/'));
      assert.equal(report.imported.length,4);
      assert.deepEqual(JSON.parse(fs.readFileSync(packageFile)),before);
      await seek(frame);
      await page.click('[data-filter=shapes]');await page.click('#insertRect');await count(report.before+1);
      report.shape=await sample();
      await page.click('[data-filter=texts]');await page.click('#insertText');await count(report.before+2);
      report.text=await sample();
      assert.equal(report.text.from,frame);
      const text=await page.evaluateHandle(()=>document.querySelector('#panel').shadowRoot.querySelector('textarea[data-field=text]'));
      await text.evaluate(n=>{n.value='限时 ¥69 起';n.dispatchEvent(new Event('change',{bubbles:true}));});
      await ready();
      assert.equal(await page.$eval('[data-layer="'+report.text.id+'"]',n=>n.textContent),'限时 ¥69 起');
      await page.click('#undo');await ready();
      assert.equal(await page.$eval('[data-layer="'+report.text.id+'"]',n=>n.textContent),'新文字');
      await page.click('#redo');await ready();
      await page.click('[data-filter=assets]');
      const a=await drop('Media/night.svg','surface',.21,.72);
      const b=await drop('Media/night.svg','surface',.70,.34);
      assert.notEqual(a.id,b.id);
      assert(Math.abs(a.pivot[0]-scene.width*.21)<2);
      report.repeated=[a,b];
      await page.click('#undo');await count(report.before+3);
      assert((await inventory()).includes('Media/night.svg'));
      await page.click('#redo');await count(report.before+4);
      report.video=await drop('Media/sea.webm','timeline',.42,.5);
      report.music=await drop('Media/bed.wav','timeline',.46,.5);
      assert.equal(report.music.audio,true);
      for(const [layer,percent] of [[report.video,.42],[report.music,.46]])
        assert(Math.abs(layer.from-percent*(scene.duration??scene.timing.duration))<=1);
      await page.click('#save');
      await page.waitForFunction(()=>document.getElementById('status').textContent==='已保存');
      await page.reload();await ready();
      assert.equal(await length(),report.before+6);
      const updated=JSON.parse(fs.readFileSync(packageFile));
      assert.deepEqual(updated.compositions[0].objects.slice(0,report.before),scene.objects);
      await seek(frame);
      await page.screenshot({path:path.join(out,'editor.png')});
      report.savedCount=await length();
      assert.deepEqual(report.errors,[]);
    } catch(error){
      console.error(report,await page.$eval('#notice',n=>n.textContent).catch(()=>null));
      await page.screenshot({path:path.join(out,'failure.png')});throw error;
    }
  });
  const snapshot=await prepare({directory,mode:'export'});
  const reference=await still(snapshot,frame);
  const preview=await still(await prepare({directory}),frame);
  assert(PNG.sync.read(reference).data.equals(PNG.sync.read(preview).data));
  fs.writeFileSync(path.join(out,'saved.png'),reference);
  report.sameRgba=true;
  fs.writeFileSync(path.join(out,'report.json'),JSON.stringify(report,null,2));
  console.log(report);
} finally {await editor.close();}
}finally{fs.rmSync(out,{recursive:true,force:true});}
