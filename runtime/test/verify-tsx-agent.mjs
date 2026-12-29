import assert from 'node:assert/strict';
import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs';
import {installAuthor} from './offline-author.mjs';

const dir=fs.mkdtempSync(path.join(os.tmpdir(),'vb-tsx-agent-'));
const directory=path.join(dir,'project'),executable=path.join(dir,'pi.mjs');
// Only the fixture may answer a model request. Set up the isolated state
// before importing the editor, including when running this test standalone.
Object.assign(process.env,{VIDBRICKS_HOME:dir,VIDBRICKS_SYSTEM_PI:'off',VIDBRICKS_PI:executable,
  PI_CODING_AGENT_DIR:path.join(dir,'offline'),npm_config_offline:'true',PATH:dir});
if(process.platform==='win32')process.env.APPDATA=dir;
const {listVersions}=await import('../version-store.mjs');
const {startEditor}=await import('../editor.mjs');
const {prepare,still}=await import('../host.mjs');
const {hotfixStore}=await import('../hotfix.mjs');
const {withPage}=await import('../../scripts/render/browser.mjs');
const {videoGuide}=await import('../../src/video-guide.mjs');
fs.cpSync(path.resolve(import.meta.dirname,'../../starter'),directory,{recursive:true,filter:file=>path.basename(file)!=='.vidbricks'});
const read=file=>fs.readFileSync(path.join(directory,file),'utf8');
const original=read('src/art.tsx'),manifest=()=>JSON.parse(read('vidbricks-project.json'));
const program={name:'Orbit',components:[{name:'Sky',renderer:'canvas'},{name:'Orbit',props:{speed:{type:'number',editable:true,label:'速度',default:2}}}],
  objects:[{id:'sky',name:'天空',component:'Sky',size:[640,360]},{id:'orb',component:'Orbit',name:'轨道',size:[600,300],props:{speed:2}}]};
const source="import type {Input} from './input';import {color} from './style/color';export default {Sky:()=>({draw(canvas:HTMLCanvasElement){canvas.getContext('2d')!.fillRect(0,0,80,80)},bounds:{sky:{left:0,top:0,width:80,height:80}}}),Orbit:({time,props}:Input)=><svg width={600} height={300}><circle id='orbit' cx={120+time*props.speed} cy={150} r={80} fill={color}/></svg>};";
fs.writeFileSync(executable+'.json',JSON.stringify({source,program,skill:videoGuide('skill'),png:import.meta.resolve('pngjs')}));
installAuthor(executable,async({call,prompt})=>{
  const {source,program,skill,png}=JSON.parse(fs.readFileSync(import.meta.filename+'.json','utf8'));
  const {PNG}=await import(png);
  const run=async(name,args)=>{
    const reply=await call(name,args);
    assert(!reply.isError,name+' '+reply.content[0].text?.slice(0,500));
    return reply;
  };
  const text=async(name,args)=>(await run(name,args)).content[0].text;
  const task=async section=>JSON.parse(await text('video_task',{section}));
  const read=path=>text('video_read',{path});
  const write=(path,content)=>run('video_write',{path,content});
  assert(!process.argv.includes('--skill'));
  assert.equal(await text('video_guide',{document:'skill'}),skill);
  const instruction=(await task('instruction')).prompt;
  const reopen=instruction.includes('调整轨道颜色');
  const branch=!reopen&&instruction.includes('回到红色');
  const follow=branch||instruction.includes('第二次');
  const action=branch?'branch':reopen?'reopen':follow?'blue':'new';
  // A new model invocation must never be used to fix the deliberate type error.
  fs.writeFileSync(import.meta.filename+'.'+action,'started',{flag:'wx'});
  if(branch||reopen){
    assert(!prompt.includes('仅蓝色版本'),'obsolete context in prompt');
    assert(!JSON.stringify(await task('history')).includes('仅蓝色版本'),'obsolete context in history');
  }
  const colorFile='drawings/style/color.ts';
  const color=follow&&!branch?'#66bbee':'#ff2244';
  const colorSource="export const color:string='"+color+"';";
  const input='export type Input={time:number,props:{speed:number}};';
  const frames=[0,60];
  const sketch=(path,content)=>run('video_workspace',{action:'write',path:'work/'+path,content});
  await sketch('drawings/input.ts',input);
  await sketch('drawings/art.tsx',source);
  await sketch(colorFile,colorSource);
  await sketch('design.json',JSON.stringify(program));
  const design=await run('video_workspace',{action:'present',path:'work/design.json',frames,
    outcomes:[{kind:'change',goal:'圆形向右移动，颜色为 '+color}]});
  assert.equal(design.details.status,'approved');
  if(follow){
    assert((await task('drawings')).files.includes(colorFile));
    assert.equal(await read('drawings/art.tsx'),source);
    if(branch||reopen)assert.match(await read(colorFile),/#ff2244/);
    await write(colorFile,colorSource);
  }else{
    assert(instruction.includes('用 TSX 创建轨道动画'));
    assert(!prompt.includes(skill),'普通工程请求不应自动加载 VidBricks 默认 Skill');
    assert(prompt.includes('【VidBricks 工程资源视图】'),'普通工程请求仍应保留工程资源视图');
    await write('drawings/input.ts',input);
    await write('drawings/art.tsx',source);
    await write(colorFile,'export const color:string=123;');
    await write('scene.json',JSON.stringify(program));
    const invalid=await call('video_check');
    assert(invalid.isError,'expected a real TSX type error');
    assert.match(invalid.content[0].text,/组件类型检查失败/);
    assert.match(invalid.content[0].text,/color\.ts/);
    await write(colorFile,(await read(colorFile)).replace('123',"'#ff2244'"));
    assert.match(await read(colorFile),/#ff2244/);
  }
  // Inspect the composited PNGs from the actual candidate after each edit.
  const observed=await run('video_frames',{frames});
  const rgb=parseInt(color.slice(1),16);
  const positions=observed.content.filter(b=>b.type==='image').map(b=>{
    const {width,data}=PNG.sync.read(Buffer.from(b.data,'base64'));
    let sum=0,count=0;
    for(let i=0;i<data.length;i+=4)if(data.readUInt32BE(i)>>>8===rgb){
      sum+=i/4%width;count++;
    }
    assert(count>0,'missing '+color);
    return Math.round(sum/count);
  });
  assert.equal(positions.length,frames.length);
  assert(positions[1]>positions[0],'expected rightward motion '+positions);
  const checked=await run('video_verify',{review:{revision:observed.details.revision,pass:true,
    outcomes:[{frames,finding:color+' 圆心横坐标 '+positions.join(' → '),pass:true}]}});
  assert.equal(checked.details.delivery.status,'passed',JSON.stringify(checked.details.delivery));
  assert.equal(checked.details.validation.structure,'passed');
  assert(checked.content.some(block=>block.type==='image'));
  fs.appendFileSync(import.meta.filename+'.turns',action+'\n');
  return '已完成轨道动画。';
});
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
    async function approveAndWait(){
      await page.click('#aiRequest');
      await page.waitForFunction(()=>document.querySelector('#aiMode').disabled);
      const approve='#aiSheet .designApprove:enabled';
      await page.waitForFunction(selector=>document.querySelector(selector)||!document.querySelector('#aiMode').disabled,
        {timeout:65000},approve);
      if(!await page.$(approve))throw Error(await page.$eval('#aiSheet',n=>n.innerText.slice(-750)));
      assert.equal(await page.$$eval('#aiSheet .designReview:has(.designActions) img',
        rows=>rows.filter(img=>img.naturalWidth&&img.clientHeight).length),2);
      await page.click(approve);
      await page.waitForFunction(()=>!document.querySelector('#aiMode').disabled,{timeout:65000});
    }
    async function run(prompt,color){
      await page.click('#assistant');
      await page.waitForFunction(()=>document.querySelector('#agentPicker')?.value==='pi');
      assert.equal(await page.$eval('#aiModel',n=>n.value),'');
      await page.$eval('#aiPrompt',(n,text)=>{n.value=text;n.dispatchEvent(new Event('input'));},prompt);
      await approveAndWait();
      if(!await page.$('.aiSourceNotice'))throw Error(await page.$eval('#aiSheet',n=>n.innerText.slice(-750)));
      const sourceText=await page.$$eval('.aiSource',nodes=>{
        const source=nodes.find(n=>n.querySelector('summary')?.textContent==='drawings/art.tsx');
        if(source)source.open=true;
        return !!source;
      });
      assert(sourceText);
      await page.waitForSelector('.aiSource pre');
      assert.equal(await page.$eval('.aiSource pre',n=>n.textContent),source);
      await checkFrame(color);
      await page.click('#aiBefore');
      assert(!await page.$('#surface iframe'));
      await page.click('#aiAfter');await checkFrame(color);
      if(color==='#ff2244'){
        const follow=async text=>{
          await page.type('#aiPrompt',text);
          await approveAndWait();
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
      const response=await page.evaluate(async(api,initial)=>{
        const res=await fetch(api,{method:'POST',headers:{'Content-Type':'application/json'},
          body:JSON.stringify({...initial,manifest:{...initial.manifest,art:'src/ai-'+'0'.repeat(32)+'/index.tsx'}})});
        return {ok:res.ok,text:await res.text()};
      },api,initial);
      assert(!response.ok);
      assert.match(response.text,/草稿组件版本/);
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
    assert.deepEqual(fs.readFileSync(executable+'.turns','utf8').trim().split('\n'),['new','blue','branch','reopen']);
    console.log('PASS TSX type repair, isolated preview, draft undo/redo, save/reopen, source follow-up, export');
  });
}catch(error){
  if(fs.existsSync(executable+'.log'))console.error(fs.readFileSync(executable+'.log','utf8').slice(0,1200));
  throw error;
}finally{await editor.close();fs.rmSync(dir,{recursive:true,force:true});}
