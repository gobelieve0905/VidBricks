import fs from 'node:fs';
import path from 'node:path';
import {startEditor} from '../editor.mjs';
import {withPage} from '../../scripts/render/browser.mjs';
import assert from 'node:assert/strict';

export const root=path.resolve(import.meta.dirname,'../..');
export function products(out,language='zh') {
  return [['柚子','#fecc4e','#d65714','#fff2c1'],['青提','#b8d989','#285e50','#e7f5d2'],['蜜桃','#ffb697','#942940','#ffe4c6']].map(([name,a,b,c],i)=>{
    const file=path.join(out,(language==='ja'?'ja-':'')+name+'.svg');
    fs.writeFileSync(file,`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 640" width="640" height="640">
    <defs>
      <linearGradient id="a" x2=".9" y2="1"><stop stop-color="${c}"/><stop offset="1" stop-color="${a}"/></linearGradient>
      <linearGradient id="b"><stop stop-color="#000" stop-opacity=".15"/><stop offset=".18" stop-color="#fff" stop-opacity=".34"/><stop offset=".49" stop-color="#fff" stop-opacity=".02"/><stop offset=".9" stop-color="#000" stop-opacity=".16"/><stop offset="1" stop-color="#fff" stop-opacity=".1"/></linearGradient>
    </defs>
    <rect width="640" height="640" fill="url(#a)"/>
    <circle cx="320" cy="330" r="257" fill="${c}" opacity=".83"/>
    <ellipse cx="348" cy="565" rx="170" ry="14" fill="${b}" opacity=".23"/>
    <g fill="none" stroke="white" stroke-width="3" opacity=".84">
    <circle cx="146" cy="154" r="29"/><circle cx="113" cy="220" r="11"/><circle cx="476" cy="108" r="19"/>
    <circle cx="520" cy="344" r="51"/><circle cx="522" cy="426" r="12"/><circle cx="154" cy="447" r="70"/></g>
    <g transform="rotate(${[-10,10,-4][i]} 320 320)">
    <path d="M213 100 Q214 76 320 76 T427 100 L447 134 V510 Q447 551 416 555 H224 Q193 551 193 510 V134Z" fill="${a}"/>
    <path d="M193 352Q320 270 447 366V511 Q447 550 416 554H224Q193 550 193 511Z" fill="${b}"/>
    <ellipse cx="320" cy="93" rx="111" ry="13" fill="#dbdbce" stroke="#fafaf7" stroke-width="6"/>
    <ellipse cx="320" cy="91" rx="95" ry="8" fill="#a9a999"/>
    <g text-anchor="middle" fill="${b}" font-family="sans-serif" font-weight="bold">
      <text font-size="24" x="320" y="167" letter-spacing="5">NAMI</text>
      <text font-size="70" x="320" y="243">SODA</text>
      <text font-size="26" x="320" y="287" letter-spacing="3">0${i+1} / 330 ML</text>
      <text font-size="34" x="320" y="491" fill="${c}">${language==='ja'?['ゆず','マスカット','もも'][i]+'ソーダ':name+'气泡'}</text>
    </g>
    <g transform="translate(320,377)"><circle r="54" fill="${a}" stroke="${c}" stroke-width="5"/>
    ${Array.from({length:8},(_,n)=>'<path d="M0 12V44" stroke="'+c+'" stroke-width="4" transform="rotate('+n*45+')"/>').join('')}</g>
    <rect x="193" y="111" width="254" height="437" rx="20" fill="url(#b)"/></g></svg>`);
    return file;
  });
}

export async function exercise(prefix,source,run,existing) {
  const qa=path.join(root,'qa/vidbricks-final');
  fs.mkdirSync(qa,{recursive:true});
  const out=existing??fs.mkdtempSync(path.join(qa,prefix+'-')),directory=path.join(out,'工作样片');
  console.log(out);
  if(!existing)fs.cpSync(source,directory,{recursive:true,filter:f=>!['node_modules','.vidbricks','exports','.git'].includes(path.basename(f))});
  const server=await startEditor({directory});
  const report={errors:[]};
  try {
    await withPage({script:'window.seekFrame=async()=>{}',job:{scene:{width:1460,height:930}}},async({page})=>{
      page.on('pageerror',err=>report.errors.push(err.message));
      page.setDefaultTimeout(12000);
      const ready=()=>page.waitForFunction(()=>window.vidbricks&&'frame' in document.body.dataset);
      const shot=name=>page.screenshot({path:path.join(out,name+'.png')});
      const seek=async f=>{await page.evaluate(f=>window.vidbricks.seek(f),f);await ready();};
      const set=async(sel,value)=>page.$eval(sel,(n,v)=>{
        if(n.type==='checkbox')n.checked=!!v;else n.value=v;
        for(const event of ['input','change'])n.dispatchEvent(new Event(event,{bubbles:true}));
      },value);
      const model=async sel=>{
        const id=process.env.TEST_MODEL;
        if(!id)throw Error('请用 TEST_MODEL 指定已配置模型');
        await page.waitForFunction((sel,id)=>Array.from(document.querySelector(sel).options).some(o=>o.value===id),{},sel,id);
        await page.select(sel,id);
      };
      const openAI=async(action='refine')=>{
        await page.click('#assistant');await model('#aiModel');
        if(action!=='refine')await page.select('#aiMode',action);
      };
      const save=async()=>{
        await page.click('#save');
        await page.waitForFunction(()=>document.querySelector('#status').textContent==='已保存');
      };
      const edit=async value=>{
        await page.evaluate(value=>{
          const control=document.querySelector('#panel').shadowRoot.querySelector('[data-field=text]');
          control.value=value;control.dispatchEvent(new Event('change',{bubbles:true}));
        },value);
        await ready();
      };
      const send=async prompt=>{
        await set('#aiPrompt',prompt);await page.click('#aiRequest');
        await page.waitForFunction(()=>!document.querySelector('#aiMode').disabled,{timeout:180000});
      };
      try {
        await page.goto(server.url);await ready();
        await run({out,directory,report,server,page,shot,seek,ready,set,model,openAI,save,edit,send});
        assert.deepEqual(report.errors,[]);
        fs.writeFileSync(path.join(out,'report.json'),JSON.stringify(report,null,2));
        console.log(report);
      }catch(e) {
        await shot('failure');
        console.log(report,await page.evaluate(()=>[document.querySelector('dialog[open] footer')?.innerText,document.querySelector('#notice')?.innerText]));
        throw e;
      }
    });
  } finally {await server.close();}
}
