import {copyStarter} from '../../test/starter-fixture.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {PNG} from 'pngjs';
import {startEditor} from '../editor.mjs';
import {prepare,still} from '../host.mjs';
import {withPage} from '../../scripts/render/browser.mjs';

const repo=path.resolve(import.meta.dirname,'../..'),parent=path.join(repo,'qa/vidbricks-final');
fs.mkdirSync(parent,{recursive:true});
const out=fs.mkdtempSync(path.join(parent,'type-')),directory=path.join(out,'文字工程');
console.log(out);
copyStarter(directory);
const editor=await startEditor({directory});
const report={errors:[]};
try {
  await withPage({script:'window.seekFrame=async()=>{}',job:{scene:{width:1380,height:896}}},async({page})=>{
    page.on('pageerror',err=>report.errors.push(err.message));
    page.setDefaultTimeout(7000);
    const ready=()=>page.waitForFunction(()=>window.vidbricks&&document.body.dataset.frame==='0');
    const set=async(selector,value)=>page.$eval(selector,(n,v)=>{
      if(n.type==='checkbox')n.checked=v;else n.value=v;
      n.dispatchEvent(new Event('change',{bubbles:true}));
    },value);
    const edit=async text=>{
      await page.evaluate(text=>{
        const n=document.querySelector('#panel').shadowRoot.querySelector('[data-field=text]');
        n.value=text;n.dispatchEvent(new Event('change',{bubbles:true}));
      },text);
      await ready();
    };
    const show=()=>page.evaluate(()=>document.querySelector('#panel').shadowRoot.querySelector('#openType').click());
    const target='#hits [data-hit="scene:title"]:not(.outline)';
    try {
      await page.goto(editor.url);await ready();await page.click(target);
      await edit('限时 ¥69 起');await show();
      await page.$eval('#richSource',n=>{n.setSelectionRange(3,6);n.dispatchEvent(new Event('select'));});
      for(const [key,value] of Object.entries({fontSize:34,fontWeight:900,color:'#ff924c',shadowX:1,shadowY:2,stroke:1}))
        await set('#typography [data-field="'+key+'"]',value);
      await page.screenshot({path:path.join(out,'range.png')});
      await page.click('#applyTypography');await ready();
      await edit('限时 ¥129 起');
      report.spans=await page.$$eval('[data-rich] span',nodes=>nodes.map(n=>({text:n.textContent,size:n.style.fontSize,weight:n.style.fontWeight,color:n.style.color})));
      assert.deepEqual(report.spans.map(s=>s.text),['限时 ','¥129',' 起']);
      assert.equal(report.spans[1].size,'34px');
      assert.equal(report.spans[1].weight,'900');
      assert.equal(report.spans[1].color,'rgb(255, 146, 76)');
      await show();
      await page.$eval('#richSource',n=>{n.value='Best deal of the entire season! From $129. Offer valid this weekend only. '+String.fromCodePoint(0x10ffff);
        n.dispatchEvent(new Event('input'));});
      report.warning=await page.$eval('#typography .warning',n=>n.textContent);
      assert.match(report.warning,/字形/);assert.match(report.warning,/超出/);assert.match(report.warning,/复核/);
      await page.screenshot({path:path.join(out,'review.png')});
      await page.keyboard.press('Escape');
      await page.click('#undo');await ready();
      assert.equal(await page.$eval('[data-demo-title]',n=>n.textContent),'限时 ¥69 起');
      await page.click('#redo');await ready();await page.click('#save');
      await page.waitForFunction(()=>document.getElementById('status').textContent==='已保存');
      await page.reload();await ready();
      assert.deepEqual(await page.$$eval('[data-rich] span',nodes=>nodes.map(n=>n.textContent)),['限时 ','¥129',' 起']);
      await page.click(target);
      await page.screenshot({path:path.join(out,'reopened.png')});
      assert.deepEqual(report.errors,[]);
    } catch(err) {
      console.log(report,await page.$eval('#notice',n=>n.textContent));await page.screenshot({path:path.join(out,'failure.png')});throw err;
    }
  });
  const saved=await still(await prepare({directory,mode:'export'}),0);
  const preview=await still(await prepare({directory}),0);
  assert(PNG.sync.read(saved).data.equals(PNG.sync.read(preview).data));
  report.sameRgba=true;
  fs.writeFileSync(path.join(out,'title.png'),saved);
  fs.writeFileSync(path.join(out,'report.json'),JSON.stringify(report,null,2));
  console.log(report);
} finally {await editor.close();}
