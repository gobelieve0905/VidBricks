import {listVersions} from '../version-store.mjs';
import assert from 'node:assert/strict';
import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs';
import {startEditor} from '../editor.mjs';
import {prepare,still} from '../host.mjs';
import {hotfixStore} from '../hotfix.mjs';
import {withPage} from '../../scripts/render/browser.mjs';

const dir=fs.mkdtempSync(path.join(os.tmpdir(),'vb-tsx-agent-'));
const directory=path.join(dir,'project'),executable=path.join(dir,'pi.mjs');
fs.cpSync(path.resolve(import.meta.dirname,'../../starter'),directory,{recursive:true});
const read=file=>fs.readFileSync(path.join(directory,file),'utf8');
const original=read('src/art.tsx'),manifest=()=>JSON.parse(read('vidbricks-project.json'));
const program={name:'Orbit',components:[{name:'Sky',renderer:'canvas'},{name:'Orbit',props:{speed:{type:'number',editable:true,label:'速度',default:2}}}],
  objects:[{id:'sky',name:'天空',component:'Sky',size:[640,360]},{id:'orb',component:'Orbit',name:'轨道',size:[600,300],props:{speed:2}}]};
const source="import type {Input} from './input';import {color} from './style/color';export default {Sky:()=>({draw(canvas:HTMLCanvasElement){canvas.getContext('2d')!.fillRect(0,0,80,80)},bounds:{sky:{left:0,top:0,width:80,height:80}}}),Orbit:({time,props}:Input)=><svg width={600} height={300}><circle id='orbit' cx={120+time*props.speed} cy={150} r={80} fill={color}/></svg>};";
fs.writeFileSync(executable,[
  "import fs from 'node:fs';import {createInterface} from 'node:readline';",
  "if(process.argv.includes('--version')){console.log('1.10.0');process.exit();}",
  "const model={id:'test',name:'test',provider:'mock'},send=m=>console.log(JSON.stringify(m));",
  "for await(const line of createInterface({input:process.stdin})){",
  "const {id,type,message}=JSON.parse(line);send({type:'response',id,success:true,data:{model,models:[model],disposition:'started'}});",
  "if(type!=='prompt')continue;",
  "if(!message.includes('VidBricks Skill')||!process.argv.includes('--skill'))throw Error('skill missing');",
  "fs.mkdirSync('drawings/style',{recursive:true});",
  "const branch=message.includes('\"brief\":\"回到红色'),follow=message.includes('第二次')||branch;",
  "if(branch&&(!fs.readFileSync('drawings/style/color.ts','utf8').includes('#ff2244')||message.includes('仅蓝色版本')))throw Error('did not branch from selected source');",
  "if(message.includes('调整轨道颜色')&&message.includes('仅蓝色版本'))throw Error('obsolete context after reload');",
  "if(follow&&!fs.existsSync('drawings/art.tsx'))throw Error('lost source');",
  "if(!follow)fs.writeFileSync('drawings/input.ts','export type Input={time:number,props:{speed:number}};');",
  "if(!follow){fs.writeFileSync('drawings/art.tsx',"+JSON.stringify(source)+");fs.writeFileSync('scene.json',"+JSON.stringify(JSON.stringify(program))+");}",
  "const value=branch?\"'#ff2244'\":follow?\"'#66bbee'\":message.includes('组件类型检查失败')?\"'#ff2244'\":'123';",
  "fs.writeFileSync('drawings/style/color.ts','export const color:string='+value+';');",
  "send({type:'tool_execution_end',toolName:'write',isError:false,result:{content:[{type:'text',text:JSON.stringify({written:['drawings/style/color.ts']})}]}});send({type:'message_end',message:{role:'assistant',stopReason:'stop',content:[]}});send({type:'agent_settled'});}"
].join('\n'));
const editor=await startEditor({directory,executable,hotfixes:hotfixStore({home:dir})});
try{
  await withPage({job:{scene:{width:1470,height:840}},script:'window.seekFrame=()=>{}'},async({page})=>{
    page.setDefaultTimeout(15000);
    page.on('pageerror',e=>console.error(e.message));
    page.on('console',e=>{if(e.type()==='error')console.error(e.text().slice(0,240));});
    await page.goto(editor.url);
    const ready=()=>page.waitForFunction(()=>window.vidbricks);
    await ready();
    async function checkFrame(color){
      const handle=await page.waitForSelector('#surface iframe');
      const frame=await handle.contentFrame();
      await frame.waitForSelector('#orbit');
      assert(await frame.$('canvas[data-frame-surface]'));
      assert.equal(await frame.$eval('#orbit',n=>n.getAttribute('fill')),color);
      assert(await frame.evaluate(()=>{try{void parent.document;return false;}catch{return true;}}));
    }
    async function run(prompt,color){
      await page.click('#assistant');
      await page.waitForSelector('#aiModel option[value="mock/test"]');
      assert.equal(await page.$eval('#aiMode',n=>n.value),'generate');
      await page.$eval('#aiPrompt',(n,text)=>{n.value=text;n.dispatchEvent(new Event('input'));},prompt);
      await page.click('#aiRequest');
      if(color==='#ff2244'){
        await page.waitForSelector('[data-field=askSeconds]');
        await page.click('.aiSettingsConflict .primary');
        await page.waitForFunction(()=>document.querySelector('#aiMode').disabled);
      }
      await page.waitForFunction(()=>!document.querySelector('#aiMode').disabled,{timeout:40000});
      if(!await page.$('.aiSourceNotice'))throw Error(await page.$eval('#aiSheet',n=>n.innerText.slice(-750)));
      await page.click('.aiSource summary');
      await page.waitForSelector('.aiSource pre');
      assert.equal(await page.$eval('.aiSource pre',n=>n.textContent),source);
      await checkFrame(color);
      await page.click('#aiBefore');
      assert(!await page.$('#surface iframe'));
      await page.click('#aiAfter');await checkFrame(color);
      if(color==='#ff2244'){
        const follow=async text=>{
          await page.type('#aiPrompt',text);
          await page.click('#aiRequest');
          await page.waitForFunction(()=>!document.querySelector('#aiMode').disabled,{timeout:40000});
          assert.equal(await page.$eval('#aiSheet footer output',n=>n.textContent),'');
        };
        await follow('第二次，改为仅蓝色版本');
        await checkFrame('#66bbee');
        await page.click('.versionList button:first-child');await checkFrame('#ff2244');
        await follow('回到红色，保留原来的轨道');
        assert.equal(await page.$$eval('.versionList button',nodes=>nodes.length),3);
        await checkFrame('#ff2244');
      }
      await page.click('#aiAccept');
      await page.waitForFunction(()=>document.querySelector('#status').classList.contains('dirty'));
      await checkFrame(color);
    }
    const initial=await (await fetch(editor.url+'/job')).json();
    for(const api of ['/drawing','/save']){
      const response=await fetch(editor.url+api,{method:'POST',headers:{Origin:editor.url,'Content-Type':'application/json'},
        body:JSON.stringify({...initial,manifest:{...initial.manifest,art:'src/ai-'+'0'.repeat(32)+'/index.tsx'}})});
      assert(!response.ok);
      assert.match(await response.text(),/草稿组件版本/);
    }
    await run('用 TSX 创建轨道动画','#ff2244');
    assert.equal(manifest().art,'src/art.tsx');
    assert(!fs.readdirSync(path.join(directory,'src')).some(n=>n.startsWith('ai-')));
    await page.click('#undo');
    assert(!await page.$('#surface iframe'));
    await page.click('#redo');await checkFrame('#ff2244');
    async function save(){
      await page.click('#save');
      await page.waitForFunction(()=>!document.querySelector('#undo').disabled&&document.querySelector('#status').textContent==='已保存');
    }
    const draftStatus=await page.evaluate(()=>document.querySelector('#status').textContent);
    assert(draftStatus.startsWith('未保存'));
    await save();
    const first=manifest().art;
    assert.match(first,/^src\/ai-/);
    assert(read(first).includes('original'));
    await page.reload();await ready();await checkFrame('#ff2244');
    await run('第二次，调整轨道颜色','#66bbee');
    await save();
    assert.notEqual(manifest().art,first);
    assert(!read(manifest().art).includes(first.split('/')[1]));
    assert.equal(read('src/art.tsx'),original);
    await page.click('#undo');await checkFrame('#ff2244');
    await page.click('#redo');await checkFrame('#66bbee');
    await page.reload();await ready();await checkFrame('#66bbee');
    assert.deepEqual(listVersions(directory).filter(n=>n.source!=='legacy').map(n=>n.source),['save','protect','save','protect']);
    const snapshot=await prepare({directory,mode:'export'});
    const frames=new Map();
    await withPage(snapshot,async({page})=>{
      const blocked=await page.evaluate(async()=>{
        const violation=new Promise(resolve=>document.addEventListener('securitypolicyviolation',
          e=>resolve(e.effectiveDirective),{once:true}));
        try{await fetch('http://127.0.0.1:1/denied');return 'allowed';}
        catch{return Promise.race([violation,new Promise(resolve=>setTimeout(()=>resolve('timeout'),1000))]);}
      });
      assert.equal(blocked,'connect-src');
      for(const f of [0,1,2,60,2,2,0,60,1]){
        await page.evaluate(f=>window.seekFrame(f),f);
        const bytes=Buffer.from(await page.screenshot());
        if(frames.has(f))assert.ok(frames.get(f).equals(bytes),'乱序或重复取帧不一致 '+f);
        frames.set(f,bytes);
      }
    });
    assert(!frames.get(0).equals(frames.get(60)));
    const reopened=await prepare({directory,mode:'export'});
    for(const f of [0,60])assert.ok(frames.get(f).equals(await still(reopened,f)));
    const file=path.join(directory,manifest().art);
    const saved=read(manifest().art);
    try{
      fs.writeFileSync(file,"import 'node:fs';\n"+saved);
      await assert.rejects(prepare({directory,mode:'export'}),/未支持依赖/);
    }finally{fs.writeFileSync(file,saved);}
    console.log('PASS TSX type repair, isolated preview, draft undo/redo, save/reopen, source follow-up, export');
  });
}finally{await editor.close();fs.rmSync(dir,{recursive:true,force:true});}
