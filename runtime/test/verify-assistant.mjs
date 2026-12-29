import {copyStarter} from '../../test/starter-fixture.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {startEditor} from '../editor.mjs';
import {withPage} from '../../scripts/render/browser.mjs';

const root=path.resolve(import.meta.dirname,'../..');
const out=fs.mkdtempSync(path.join(root,'qa/vidbricks-final/ai-window-'));
const directory=path.join(out,'选中改稿');
console.log(out);
copyStarter(directory);
const refine=path.join(directory,'vidbricks-refine.json');
const values=JSON.parse(fs.readFileSync(refine,'utf8'));
values.layers={LayeredScene:{edits:{'scene:title':{protect:['position','scale']}},components:{}}};
fs.writeFileSync(refine,JSON.stringify(values));
const editor=await startEditor({directory});
const report={errors:[]};
try {
  await withPage({script:'window.seekFrame=async()=>{}',job:{scene:{width:1430,height:930}}},async({page})=>{
    page.setDefaultTimeout(10000);
    page.on('pageerror',e=>report.errors.push(e.message));
    const open=async()=>{
      await page.click('#assistant');
      await page.waitForSelector('#aiPrompt');
      await page.waitForFunction(model=>Array.from(document.querySelector('#aiModel').options).some(o=>o.value===model),{},process.env.TEST_MODEL);
      await page.select('#aiModel',process.env.TEST_MODEL);
    };
    const send=async prompt=>{
      await page.$eval('#aiPrompt',(n,prompt)=>{n.value=prompt;n.dispatchEvent(new Event('input'));},prompt);
      await page.click('#aiRequest');
      await page.waitForFunction(()=>!document.querySelector('#aiMode').disabled,{timeout:180000});
      await page.waitForFunction(()=>[...document.querySelectorAll('.comparisons img')].every(n=>n.complete));
    };
    try {
      await page.goto(editor.url);await page.waitForFunction(()=>window.vidbricks);
      await page.click('#hits [data-hit="scene:title"]:not(.outline)');
      await open();
      for(const key of ['position','scale'])await page.evaluate(key=>{
        document.querySelector('#panel').shadowRoot.querySelector('[data-unlock='+key+']').click();
      },key);
      await send('仅将所选标题文案改成「春日上新」，不改样式。');
      await page.screenshot({path:path.join(out,'proposal.png')});
      assert.equal(await page.$$eval('.comparisons img',nodes=>nodes.length),2);
      assert.equal(await page.$eval('[data-demo-title]',n=>n.textContent),'春日上新');
      await page.click('#aiBefore');
      assert.equal(await page.$eval('[data-demo-title]',n=>n.textContent),'设计展厅');
      await page.click('#aiSheet .close');
      await page.click('#undo');
      await open();
      assert.equal(await page.$eval('#aiAccept',n=>n.disabled),true);
      report.stale=await page.$eval('#aiSheet footer .warning',n=>n.textContent);
      await send('仅将所选标题文案改成「春日上新」，不改样式。');
      await page.click('#aiAccept');
      await page.waitForFunction(()=>document.querySelector('[data-demo-title]').textContent==='春日上新');
      await page.click('#undo');
      assert.equal(await page.$eval('[data-demo-title]',n=>n.textContent),'设计展厅');
      await page.click('#redo');await page.click('#save');
      await page.waitForFunction(()=>document.getElementById('status').textContent==='已保存');
      await page.reload();await page.waitForFunction(()=>window.vidbricks);
      report.title=await page.$eval('[data-demo-title]',n=>n.textContent);
      assert.equal(report.title,'春日上新');
      assert.deepEqual(report.errors,[]);
      fs.writeFileSync(path.join(out,'report.json'),JSON.stringify(report,null,2));console.log(report);
    }catch(e){
      await page.screenshot({path:path.join(out,'failure.png')});
      console.log(report,await page.evaluate(()=>document.querySelector('#aiSheet footer')?.innerText));throw e;
    }
  });
} finally {await editor.close();}
