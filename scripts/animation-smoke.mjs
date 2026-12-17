// Run with NODE_PATH pointing to @playwright/test, passing an installed starter.
// All edits and renders use a separate temporary project.
import assert from 'node:assert/strict';
import {execFileSync,spawn} from 'node:child_process';
import {once} from 'node:events';
import fs from 'node:fs';
import {createRequire} from 'node:module';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import {createInterface} from 'node:readline';
import {fileURLToPath} from 'node:url';
import {PNG} from 'pngjs';
import {verifyFrames} from '../src/animation-render.mjs';

const {chromium,expect}=createRequire(import.meta.url)('@playwright/test');
const cli=fileURLToPath(new URL('../bin.mjs',import.meta.url));
const runnerCleanup=process.platform==='win32' && process.env.GITHUB_ACTIONS==='true' && process.env.VIDBRICKS_ANIMATION_TEMP;
const temp=fs.mkdtempSync(path.join(runnerCleanup || os.tmpdir(),'animation-smoke-'));
const cwd=path.join(temp,'video');
const file=name=>path.join(cwd,name);
const server=net.createServer().listen(0,'127.0.0.1');
await once(server,'listening');
const env={...process.env,REMOTION_AGENT_HOME:temp,REMOTION_AGENT_PORT:String(server.address().port)};
await new Promise(resolve=>server.close(resolve));
const cache=env.PLAYWRIGHT_BROWSERS_PATH||(
  process.platform==='darwin'?path.join(os.homedir(),'Library/Caches/ms-playwright'):
  process.platform==='win32'?path.join(env.LOCALAPPDATA,'ms-playwright'):path.join(os.homedir(),'.cache/ms-playwright'));
const browserExecutable=env.REMOTION_BROWSER_EXECUTABLE??fs.globSync('chromium_headless_shell-*/**/chrome-headless-shell{,.exe}',
  {cwd:cache}).map(name=>path.join(cache,name)).filter(name=>fs.statSync(name).isFile()).sort().at(-1);
const group={id:'challenge',name:'Challenge',component:'Group',pivot:[160,90],scalable:true,group:true,
  from:0,to:62,animation:{exit:{type:'scaleOut',duration:11}},link:'exit'};
const child={id:'text',name:'Text',component:'Title',parentId:'challenge',scalable:true,pivot:[160,90],size:[100,50],from:0,to:62};
const sound={id:'fx',name:'Click',component:'AgentSfx',audio:true,parentId:'challenge',pivot:[0,0],related:true,
  anchor:'challenge',link:'exit',from:51,to:57,sync:'exit',content:{asset:{kind:'audio',default:'tap.wav',options:[{path:'tap.wav',name:'tap'}]}}};
const scene={id:'Example',layerVersion:1,animationVersion:1,layerEntry:'src/Stage.jsx',width:320,height:180,
  fps:30,duration:230,objects:[group,child,sound]};
const manifest={positionVersion:2,contentVersion:1,entry:'src/index.jsx',compositions:[scene]};
const draw=bad=>fs.writeFileSync(file('src/art.jsx'),`import React from 'react';
export const options={background:'#000'};
export default {Title:({motion})=>${bad?'motion.localFrame>=62?null:':''}<div style={{width:100,height:50,background:'red'}}/>};`);
function tone(){
  const wav=Buffer.alloc(44+9600*2);
  wav.write('RIFF');wav.writeUInt32LE(wav.length-8,4);wav.write('WAVEfmt ',8);wav.writeUInt32LE(16,16);
  wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);wav.writeUInt32LE(48000,24);wav.writeUInt32LE(96000,28);
  wav.writeUInt16LE(2,32);wav.writeUInt16LE(16,34);wav.write('data',36);wav.writeUInt32LE(wav.length-44,40);
  for(let i=0;i<9600;i++)wav.writeInt16LE(Math.round(12000*Math.sin(2*Math.PI*i*880/48000)),44+i*2);
  fs.writeFileSync(file('public/tap.wav'),wav);
}
async function drag(){
  const proc=spawn(process.execPath,[cli,'studio','src/index.jsx','--no-open'],{cwd,env,stdio:['ignore','pipe','inherit','ipc']});
  const closed=once(proc,'exit');
  const timer=setTimeout(()=>{if(proc.connected)proc.disconnect()},90000);
  let browser;
  try{
    let url;
    for await(const line of createInterface({input:proc.stdout})){
      if(line.startsWith('Remotion Agent Studio: ')){url=new URL(line.split(' ').at(-1));break}
    }
    assert.ok(url);url.pathname='/Example';
    browser=await chromium.launch();
    const page=await browser.newPage({viewport:{width:1550,height:950}});
    const errors=[];page.on('pageerror',err=>errors.push(err.message));
    await page.goto(url.href);
    const panel=page.locator('#agent-layers');
    const row=id=>panel.locator('[data-id="'+id+'"]');
    const owner=row('challenge');
    await owner.locator('[title="展开 / 折叠"]').click();
    const track=await owner.locator('.track').boundingBox();
    async function pull(selector,frames){
      const box=await owner.locator(selector).boundingBox();
      const x=box.x+box.width/2,y=box.y+box.height/2;
      await page.mouse.move(x,y);await page.mouse.down();
      await page.mouse.move(x+frames*track.width/230,y,{steps:10});
      await page.mouse.up();
    }
    await pull('[data-edge=end]',115);
    const out=panel.getByLabel('出',{exact:true});
    await expect(out).toHaveValue('177');
    if(env.ANIMATION_SCREENSHOT)await page.screenshot({path:env.ANIMATION_SCREENSHOT});
    await expect(panel.getByLabel('时间模式')).toHaveValue('自适应停留');
    await expect(row('fx').locator('.bar')).toHaveAttribute('title',/^166 – 172/);
    await expect(row('text').locator('.bar')).toHaveAttribute('title',/^0 – 177/);
    await panel.getByLabel('时间模式').selectOption('等比变速');
    await expect(row('fx').locator('.bar')).toHaveAttribute('title',/^146 – 152/);
    await panel.getByText('↶ 撤销',{exact:true}).click();
    await expect(row('fx').locator('.bar')).toHaveAttribute('title',/^166 – 172/);
    await pull('.bar',10);
    await expect(out).toHaveValue('187');
    await expect(row('fx').locator('.bar')).toHaveAttribute('title',/^176 – 182/);
    const ruler=await panel.locator('.ruler .track').boundingBox();
    await page.mouse.click(ruler.x+106*ruler.width/230,ruler.y+8);
    await expect(page.locator('.remotion-studio-composition-container [data-remotion-agent-position="text"]')).toBeVisible();
    const saved=page.waitForResponse(r=>r.url().endsWith('/refine/save')&&r.request().method()==='POST');
    await panel.getByText('保存',{exact:true}).click();
    assert.ok((await saved).ok());
    // Studio can hot-reload immediately after a save. A fresh window reads
    // the persisted revision and cannot race a reload of the original tab.
    const reopened=await browser.newPage();
    await reopened.goto(url.href);
    await expect(reopened.locator('#agent-layers [data-id="challenge"] .bar')).toHaveAttribute('title',/^10 – 187/);
    assert.deepEqual(errors,[]);
  }finally{
    clearTimeout(timer);await browser?.close();
    if(proc.connected)proc.disconnect();await closed;
    execFileSync(process.execPath,[cli,'stop'],{cwd,env,stdio:'ignore'});
  }
}
async function exported(){
  const project=createRequire(file('package.json'));
  const {bundle}=project('@remotion/bundler');
  const {openBrowser,renderStill,renderMedia,selectComposition}=project('@remotion/renderer');
  const serveUrl=await bundle({rootDir:cwd,entryPoint:file('src/index.jsx'),outDir:path.join(temp,'result'),publicDir:file('public')});
  const browser=await openBrowser('chrome',{browserExecutable});
  try{
    const opts={serveUrl,puppeteerInstance:browser,browserExecutable};
    const composition=await selectComposition({...opts,id:'Example'});
    const red=async frame=>{
      const {buffer}=await renderStill({...opts,composition,frame,imageFormat:'png'});
      const {data}=PNG.sync.read(buffer);
      let count=0;for(let i=0;i<data.length;i+=4)if(data[i]>100)count++;
      return count;
    };
    assert.equal(await red(106),5000);
    const exiting=await red(181);assert.ok(exiting>0&&exiting<5000);
    assert.equal(await red(187),0);
    const {buffer:wav}=await renderMedia({...opts,composition,codec:'wav',concurrency:2});
    const fmt=wav.indexOf('fmt '),data=wav.indexOf('data')+8;
    const bytesPerSecond=wav.readUInt32LE(fmt+16);
    assert.equal(wav.readUInt16LE(fmt+22),16);
    function peak(f){
      let level=0;
      for(let i=0;i<bytesPerSecond/30;i+=2)level=Math.max(level,Math.abs(wav.readInt16LE(data+Math.floor(f*bytesPerSecond/30)+i)));
      return level;
    }
    assert.ok(peak(51)<20&&peak(166)<20&&peak(175)<20&&peak(176)>500&&peak(181)>500&&peak(183)<20,'导出音效必须仅在 176–182 帧播放');
  }finally{await browser.close({silent:true})}
}
try{
  fs.cpSync(fileURLToPath(new URL('../starter/',import.meta.url)),cwd,{recursive:true});
  const source=path.resolve(process.argv[2]);
  fs.copyFileSync(path.join(source,'package.json'),file('package.json'));
  fs.cpSync(path.join(source,'node_modules'),file('node_modules'),{recursive:true,verbatimSymlinks:true});
  fs.writeFileSync(file('remotion-agent-project.json'),JSON.stringify(manifest));
  tone();draw(true);
  const bad=await verifyFrames(cwd,{layer:'challenge',browserExecutable});
  assert.deepEqual(bad.failures.map(x=>[x.layer,x.action,x.frame]),[['challenge','延长',87]]);
  draw(false);
  assert.deepEqual(await verifyFrames(cwd,{layer:'challenge',browserExecutable}),{frames:4,failures:[]});
  await drag();await exported();
  console.log('PASS 62 → 177, shift +10, preview/undo/reopen, PNG, WAV and transparent frame detection');
}finally{
  // Loaded native renderer modules remain locked until Node exits on Windows.
  if(!runnerCleanup) await fs.promises.rm(temp,{recursive:true,force:true});
}
