import './offline-environment.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {chime} from '../../test/legacy/runtime/creation.mjs';
import {startEditor} from '../editor.mjs';
import {withPage} from '../../scripts/render/browser.mjs';
import {addEdition,bind} from '../src/editions.mjs';
import {readRefinement} from '../../src/refine-store.mjs';

const directory=fs.mkdtempSync(path.join(os.tmpdir(),'vb-version-freedom-'));
let server;
try{
  fs.cpSync(path.resolve(import.meta.dirname,'../../starter'),directory,
    {recursive:true,filter:file=>path.basename(file)!=='.vidbricks'});
  const manifestFile=path.join(directory,'vidbricks-project.json');
  const manifest=JSON.parse(fs.readFileSync(manifestFile));
  const id=manifest.compositions[0].id;
  fs.writeFileSync(path.join(directory,manifest.publicDir??'public','voice.wav'),chime('pop'));
  let doc=bind({manifest,values:readRefinement(directory).values},id,'Title','text',['scene:title']);
  const versions=[];
  for(const name of ['First','Second','Third']){
    const added=addEdition(doc,id,'variant',name);
    doc=added.doc;versions.push(added.item.id);
  }
  const locale=addEdition(doc,id,'locale','English');
  fs.writeFileSync(manifestFile,JSON.stringify(locale.doc.manifest));
  server=await startEditor({directory,hotfixes:{current:()=>undefined}});
  await withPage({script:'window.seekFrame=()=>{}',job:{scene:{width:1480,height:980}}},async({page})=>{
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    page.setDefaultTimeout(10000);
    await page.goto(server.url);
    await page.waitForFunction(()=>window.vidbricks);
    const click=selector=>page.$eval(selector,n=>n.click());
    const tab=key=>click('[data-page="'+key+'"]');
    const pick=key=>click('[data-edition="'+key+'"]');
    const title='[data-variable="Title"] input';
    await click('#production');
    await tab('variant');
    assert.equal(await page.$$eval('#variantExperiment option',rows=>rows.length),2);
    await tab('variables');
    const old=await page.$eval(title,n=>n.value);
    await page.$eval(title,n=>{n.value='New title';});
    await page.$eval('[data-variable="Title"] + details',n=>{
      const rows=n.querySelectorAll('input');
      rows[0].click();rows[2].click();n.querySelector('button').click();
    });
    for(const [i,key] of ['master',...versions].entries()){
      await tab('variant');await pick(key);await tab('variables');
      assert.equal(await page.$eval(title,n=>n.value),i%2?'New title':old);
    }
    await tab('locale');await pick(locale.item.id);
    await page.$eval('#localeGlossary',n=>{n.value='新标题 = New title';n.dispatchEvent(new Event('input'));});
    await click('#applyTranslations');
    await pick('master');await pick(locale.item.id);
    assert.equal(await page.$eval('#localeGlossary',n=>n.value),'新标题 = New title');
    await page.select('#voiceFile','voice.wav');
    await click('#applyLocalMedia');
    await page.waitForFunction(()=>window.vidbricks.composition().objects.some(n=>n.role==='voice'));
    await pick('master');
    assert(!(await page.evaluate(()=>window.vidbricks.composition().objects.some(n=>n.role==='voice'))));
    await pick(locale.item.id);
    assert.equal(await page.$eval('#voiceFile',n=>n.value),'voice.wav');
    await page.select('#voiceFile','');
    await click('#applyLocalMedia');
    await page.waitForFunction(()=>!window.vidbricks.composition().objects.some(n=>n.role==='voice'));
    assert.deepEqual(errors,[]);
    console.log('PASS',process.platform,'variant targets, experiment field, locale glossary, voice track');
  });
}finally{await server?.close();fs.rmSync(directory,{recursive:true,force:true});}
