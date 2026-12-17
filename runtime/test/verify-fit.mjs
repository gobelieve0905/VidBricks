// Run with the prepared renderer. No external translation service is needed.
import assert from 'node:assert/strict';
import {prepare,editionSnapshot} from '../host.mjs';
import {addEdition} from '../src/editions.mjs';
import {root} from '../build.mjs';
import {withPage} from '../../scripts/render/browser.mjs';

const base=await prepare({mode:'export'});
const scene=base.job.manifest.compositions[0];
const title=scene.objects.find(n=>n.id==='scene:title');
const original=title.content.text;
const samples=['MMMMMMMMMM','MMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMM','MM'];
const translations={};
for(const [i,text] of samples.entries()){
  const id='fit-'+i;
  scene.objects.push({...title,id,size:[161,44],pivot:[480,100+i*60],
    typography:{basis:original,style:{fontSize:32},runs:[]}});
  translations[id]={source:original,text,locked:true};
}
for(const fit of [true,false]) {
  const {doc,item}=addEdition(base.job,scene.id,'locale','English',{translations,type:{family:'monospace',wrap:false,fit}});
  const snapshot=editionSnapshot(root,{...base,job:{...base.job,...doc}},{locale:item.id});
  const saved=JSON.stringify(snapshot.job);
  await withPage(snapshot,async({page})=>{
    const inspect=frame=>page.evaluate(async f=>{
      await window.seekFrame(f);
      return Array.from(document.querySelectorAll('[data-layer^="fit-"] [data-rich]'),n=>({
        text:n.textContent,size:parseFloat(getComputedStyle(n.firstElementChild).fontSize),
        clipped:n.scrollWidth>n.clientWidth+1||n.scrollHeight>n.clientHeight+1
      }));
    },frame);
    const rendered=await inspect(18);
    assert.deepEqual(rendered.map(r=>r.text),samples);
    const [normal,long,short]=rendered;
    if(fit) {
      assert(normal.size<32&&normal.size>=20.48);
      assert.equal(normal.clipped,false);
      assert(long.size>=20.48&&long.size<21);
    } else {
      assert.equal(normal.size,32);
      assert.equal(normal.clipped,true);
      assert.equal(long.size,32);
    }
    assert(long.clipped);
    assert.equal(short.size,32);
    assert.deepEqual(await inspect(56),rendered);
    assert.deepEqual(await inspect(3),rendered);
    console.log(JSON.stringify({fit,rendered}));
  });
  assert.equal(JSON.stringify(snapshot.job),saved);
}
