import path from 'node:path';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import {exercise} from './design-fixture.mjs';
import {editionSnapshot,prepare,still} from '../host.mjs';
import {validateProject} from '../src/contract.mjs';
import {production} from '../src/editions.mjs';
import {hash} from '../../src/files.mjs';
import {PNG} from 'pngjs';

await exercise('sizes',process.argv[2],async({page,directory,out,report,set,seek,shot,ready,save,model})=>{
  const get=()=>prepare({directory});
  const open=async()=>{await page.click('#production');await page.click('[data-page=size]');};
  const close=async()=>{await page.click('#editEdition');await ready();};
  const choose=key=>page.click('[data-edition="'+key+'"]');
  const source=await get(),id=source.job.scene.id;
  const sizes=s=>production(s.job,id).sizes;
  const project=(snapshot,size)=>editionSnapshot(directory,snapshot,{size});
  const bound=s=>validateProject(s.registry,s.job.manifest,s.job.values).get(id);
  const master=bound(source);
  const product=master.graph.all.find(n=>n.role==='product'&&n.cutIn>290);
  await seek(380);await open();await page.click('#addSizes');
  const keys=await page.$$eval('[data-edition]',entries=>entries.slice(1).map(n=>n.dataset.edition));
  assert.equal(keys.length,4);await close();await save();
  const before=await get();
  await open();await choose(keys[3]);await page.select('#sizeLayer',product.id);
  for(const [key,v] of Object.entries({anchorX:'right',offsetX:46,focusX:78,focusY:35,zoom:128}))
    await set('.ruleGrid [data-field='+key+']',v);
  await page.click('#applyFraming');
  await shot('rules');
  await page.click('[data-rule-reset=focusX]');
  assert.equal(await page.$eval('[data-field=focusX]',n=>n.value),'50');
  await set('.ruleGrid [data-field=focusX]',78);await page.click('#applyFraming');
  await page.click('#aiFraming summary');await model('#aiModel');
  await set('#framingBrief','仅调整当前镜头的主标题中心位置，保持横向中心位置百分比 x 为 27，纵向中心 y 为 28，不改其他图层和属性。');
  await page.click('#previewFraming');
  await page.waitForFunction(()=>!document.querySelector('#productionSheet .dialogBody').inert,{timeout:180000});
  await shot('proposal');assert.equal(await page.$$eval('.comparisons img',ns=>ns.length),2);
  await page.click('.editionWork > .buttonRow button.primary');
  await close();await save();
  const changed=await get();
  for(const [index,key] of keys.entries()) {
    const a=await still(project(before,key),380),b=await still(project(changed,key),380);
    assert.equal(PNG.sync.read(a).data.equals(PNG.sync.read(b).data),index!==3);
  }
  report.independent=true;
  await open();await choose('master');await page.click('[data-page=variables]');
  await set('[data-variable="零售价"] [data-field=text]','¥198');await page.click('[data-variable="零售价"] button');
  await close();await save();await page.reload();await ready();await seek(380);
  await open();
  await page.$$eval('.editionEntry input',nodes=>nodes.forEach((n,i)=>n.checked=i!==0));
  await page.click('#compareEditions');await page.waitForSelector('.comparisons img',{timeout:45000});await shot('compare');
  await choose(keys[3]);await close();await shot('landscape');
  const crop=await page.$eval('#art img[data-demo-artwork]',n=>[n.style.objectPosition,n.style.transform]);
  assert.deepEqual(crop,['78% 35%','scale(1.28)']);
  const final=await get();
  report.formats=[];
  for(const item of sizes(final)) {
    const view=project(final,item.id),graph=bound(view);
    for(let k=0;k<450;k++){
      const [a,b]=[master,graph].map(g=>g.frame(k));
      assert.deepEqual(a.cues,b.cues);
      assert.deepEqual(a.visuals.map(v=>[v.row.id,v.row.time,v.row.alpha]),b.visuals.map(v=>[v.row.id,v.row.time,v.row.alpha]));
    }
    const {visuals}=graph.frame(380);
    const price=visuals.find(o=>o.row.role==='price').input.text;
    assert.equal(price,'¥198');
    const photo=visuals.find(o=>o.row.id===product.id);
    if(item.name==='16:9'){assert.equal(photo.input.crop.x,78);assert.equal(photo.input.crop.zoom,128);}
    else assert.equal(photo.input.crop.x,50);
    const png=await still(view,380);
    fs.writeFileSync(path.join(out,item.name.replace(':','-')+'.png'),png);
    report.formats.push({name:item.name,width:item.width,height:item.height,price,crop:photo.input.crop,pivot:photo.row.tr.pivot,hash:hash(png),timingAndCues:450});
  }
});
