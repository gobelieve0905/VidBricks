import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {fixture} from './creation-case.mjs';
import {createDocument,storyboard} from '../src/story.mjs';
import {saveJson} from '../../src/files.mjs';
import {production,addEdition,changeEdition,projectView,setVariable,variableValue} from '../src/editions.mjs';
import {textRows,mergeTranslation} from '../src/localization.mjs';
import {combinations,planRows} from '../src/matrix.mjs';
import {inspectEdition} from '../src/preflight.mjs';
import {startEditor} from '../editor.mjs';
import {withPage} from '../../scripts/render/browser.mjs';
import {prepare} from '../host.mjs';

const root=fs.mkdtempSync(path.join(os.tmpdir(),'vb-production-'));
try{
  const directory=path.join(root,'source'),body=fixture(directory,false),{id}=body;
  const settings={width:360,height:640,fps:30,seconds:15,count:3};
  const files=[0,1,2].map(i=>({kind:'image',name:'彩球'+i,path:'gel-'+i+'.svg'}));
  const shots=storyboard(files.map((_,i)=>({title:'彩球'+i,button:'选购',price:'¥89',seconds:5,media:i,
    ink:'#172038',background:'#fff8e9',accent:'#a6dd83'})),settings,files);
  let doc=createDocument(body.doc,id,{settings,files,shots,prefix:'ad',parts:shots.map(()=>({sound:{kind:'audio',name:'提示',path:'hit.wav'}}))});
  const add=(axis,name,extra)=>{
    const made=addEdition(doc,id,axis,name,extra);
    doc=made.doc;return {[axis]:made.item.id};
  };
  const text=key=>({field:'text',ids:['ad:s1:'+key]});
  for(let i=0;i<5;i++){
    const choice=add('variant','开头'+(i+1));
    const view=projectView(doc,id,choice);
    doc=changeEdition(doc,id,choice,view,setVariable(view,id,text('title'),'彩球 '+(i+1)));
  }
  for(const [width,height] of [[320,180],[180,320],[240,240]]){
    const choice=add('size',width+'x'+height,{width,height,safe:5,rules:{}});
    if(width===320){
      const view=projectView(doc,id,choice);
      const next=structuredClone(view);next.values.positions['ad:s1:product']=[4,0];
      doc=changeEdition(doc,id,choice,view,next);
    }
  }
  const cta=textRows(doc,id).find(r=>r.id==='ad:s1:button');
  for(const label of ['Shop','購入','Acheter','Kaufen','Comprar','Acquista','구매','买入']){
    add('locale',label,{translations:{[cta.id]:mergeTranslation(null,cta,label,true)},media:{}});
  }
  const price=text('price');
  doc=setVariable(doc,id,price,'¥69');
  const data=production(doc,id);
  const choices=combinations(Object.fromEntries(['variant','size','locale'].map(k=>[k,data[k+'s'].map(v=>v.id)])));
  assert.equal(choices.length,120);
  saveJson(path.join(directory,'vidbricks-project.json'),doc.manifest);
  saveJson(path.join(directory,'vidbricks-refine.json'),doc.values);
  const {registry}=await prepare({directory});
  const start=performance.now(),names=new Set();
  let warnings=0;
  for(const version of ['A','B']){
    const branch=setVariable(doc,id,price,version==='A'?'¥69':'¥79');
    for(const row of planRows(branch,id,choices,version+'_{seq}_{variant}_{size}_{locale}')){
      names.add(row.file);
      const view=projectView(branch,id,row.choice);
      assert.equal(variableValue(view,id,price),version==='A'?'¥69':'¥79');
      assert.equal(variableValue(view,id,text('button')),row.params.locale);
      if(row.params.width===320)assert.deepEqual(view.values.positions['ad:s1:product'],[4,0]);
      const result=inspectEdition(branch,id,row.choice,registry);
      if(result.issues.length)warnings++;
    }
  }
  assert.equal(names.size,240);
  console.log({preflightMs:Math.round(performance.now()-start),warnings,peakKiB:process.resourceUsage().maxRSS});
  const editor=await startEditor({directory,hotfixes:{current:()=>undefined}});
  try{
    await withPage({script:'window.seekFrame=()=>{}',job:{scene:{width:1366,height:768}}},async({page})=>{
      const errors=[];
      page.on('pageerror',e=>errors.push(e.message));
      await page.evaluateOnNewDocument(()=>{
        const send=window.fetch.bind(window);
        window.fetch=(url,options)=>{
          const u=new URL(url,location.href);
          if(u.origin!==location.origin)throw Error('禁止外部请求');
          if(u.pathname==='/ai'){
            const {action}=JSON.parse(options.body);
            if(action==='agents')return Promise.resolve(Response.json({agents:[],apps:[]}));
            if(action!=='models')throw Error('禁止模型请求');
            return Promise.resolve(Response.json({models:[]}));
          }
          return send(url,options);
        };
      });
      await page.goto(editor.url);await page.waitForFunction(()=>window.vidbricks);
      await page.click('#production');
      for(const axis of ['variant','size','locale']){
        await page.click('[data-page="'+axis+'"]');
        const items=data[axis+'s'];
        assert.equal(await page.$$eval('[data-edition]',rows=>rows.length),items.length+1);
        await page.click('[data-edition="'+items[0].id+'"]');
        assert.ok((await page.$eval('.editingTarget',n=>n.innerText)).includes(items[0].name));
      }
      await page.click('[data-page=variant]');
      await page.click('[data-edition="'+data.variants[0].id+'"]');
      await page.type('#variantNames','B');
      await page.click('#forkVariants');
      assert.match(await page.$eval('.editingTarget',n=>n.innerText),/B$/);
      assert.equal(await page.$$eval('.editionDiff article',rows=>rows.length),data.variants[0].changes.length);
      await page.click('[data-reset="0"]');
      assert.equal(await page.$$eval('.editionDiff article',rows=>rows.length),data.variants[0].changes.length-1);
      await page.click('[data-edition="'+data.variants[0].id+'"]');
      assert.equal(await page.$$eval('.editionDiff article',rows=>rows.length),data.variants[0].changes.length);
      await page.click('.productionGuide button');
      assert.equal(await page.$eval('.editionTabs .active',n=>n.dataset.page),'batch');
      await page.waitForSelector('#combinationCount',{visible:true});
      assert.deepEqual(errors,[]);
    });
  }finally{await editor.close();}
  if(!process.argv.includes('--preflight'))execFileSync(process.execPath,[path.join(import.meta.dirname,'verify-queue.mjs'),directory],
    {stdio:'inherit',env:{...process.env,VIDBRICKS_QUEUE_QA:root}});
}finally{fs.rmSync(root,{recursive:true,force:true});}
