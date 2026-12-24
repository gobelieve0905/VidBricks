import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import {fork,spawnSync} from 'node:child_process';
import {once} from 'node:events';
import {createInterface} from 'node:readline';
import {setTimeout as delay} from 'node:timers/promises';
import {pathToFileURL} from 'node:url';

const here=path.resolve(import.meta.dirname,'..');
const repo=path.resolve(process.env.VIDBRICKS_PACKAGE_ROOT||here);
const load=file=>import(pathToFileURL(path.join(repo,file)).href);
const {withPage}=await load('scripts/render/browser.mjs');
const parent=process.argv[2]??path.join(here,'qa');
const out=fs.mkdtempSync(path.resolve(parent,'live-'));
const env=process.env;
env.VIDBRICKS_HOME=path.join(out,'test-state');
delete env.VIDBRICKS_AGENT;
delete env.VIDBRICKS_PI;
env.VIDBRICKS_SYSTEM_PI='off';
const temp=net.createServer().listen(0,'127.0.0.1');
await once(temp,'listening');
env.VIDBRICKS_PORT=String(temp.address().port);
temp.close();
const {studio,studioRequest}=await load('src/app-plugin.mjs');
const cli=path.join(repo,'bin.mjs');
const projects=[],windows=[],errors=[];
async function launch(name) {
  const cwd=path.join(out,name);
  // The CLI archive carries the blank-project template. This cross-window
  // test needs the selectable layers of the checked-in demonstration scene.
  fs.cpSync(path.join(here,'starter'),cwd,{recursive:true,filter:file=>path.basename(file)!=='.vidbricks'});
  const child=fork(cli,['studio','--no-open'],{cwd,env,silent:true});
  const code=once(child,'exit');
  projects.push({child,code});
  child.stderr.pipe(process.stderr);
  const timer=setTimeout(()=>child.disconnect(),30000);
  try {
    for await (const line of createInterface({input:child.stdout})) {
      if (line.startsWith('VidBricks: ')) return line.slice('VidBricks: '.length);
    }
    throw Error('VidBricks 未就绪');
  } finally {clearTimeout(timer);}
}
async function waitFor(fn) {
  for(let i=0;i<50;i++) {const data=await fn();if (data)return data;await delay(150);}
  throw Error('等待插件窗口超时');
}
try {
  const urls=[await launch('甲 工程'),await launch('乙 工程')];
  await withPage({script:'window.seekFrame=async()=>{}',job:{scene:{width:1360,height:840}}},async({page})=>{
    for(const url of urls) {
      const p=await page.browser().newPage();
      windows.push(p);
      p.on('pageerror',error=>errors.push(error.message));
      await p.setViewport({width:1360,height:840});
      await p.goto(url);
      try{
        await p.waitForFunction(()=>window.vidbricks&&document.body.dataset.frame==='0',{timeout:12000});
      }catch(error){
        console.error('Window',windows.length,errors,await p.evaluate(()=>({
          frame:document.body.dataset.frame,playback:window.vidbricks?.playback(),
          notice:document.querySelector('#notice')?.textContent
        })).catch(()=>null));
        throw error;
      }
    }
    // A duplicate tab cannot take over the original browser session.
    const duplicate=await page.browser().newPage();
    try{
      await duplicate.goto(urls[0]);
      await duplicate.waitForFunction(()=>document.body.innerText.includes('此工程已打开')||document.body.innerText.includes('already open'));
      assert.equal(await duplicate.evaluate(()=>!!window.vidbricks),false);
    }finally{await duplicate.close();}
    const list=await waitFor(async()=>{
      const result=await studio.projects();
      if(result.flatMap(v=>v.windows).length===2)return result;
    });
    const [a,b]=['甲 工程','乙 工程'].map(name=>list.find(v=>v.name===name));
    assert.equal(a.windows.length,1);
    assert.equal(b.windows.length,1);
    await assert.rejects(studio.layers({project:a.id,windowId:b.windows[0].windowId}),/windowId/);
    const scope={project:a.id,windowId:a.windows[0].windowId};
    const [main,other]=windows;
    const production=(name,args)=>studioRequest(name,{...scope,...args});
    const frame=async()=>(await production('video_frames',{frames:[18],maxEdge:320})).content[1].data;
    const original=await frame();
    const picked=await production('video_pick',{source:'draft',frames:[18]});
    assert.equal(picked.details.frames[0].frame,18);
    assert.equal(picked.content[1].type,'image');
    const evidence=JSON.parse((await production('video_task',{section:'evidence'})).content[0].text);
    assert.equal(evidence.counts.frameRequests,2);
    await production('video_append',{objects:[{id:'new-sku',name:'Product',kind:'ellipse',color:'#00ff00',size:[80,80]}]});
    const staged=await frame();
    assert.notEqual(staged,original);
    const audit=await production('video_verify',{});
    assert.equal(audit.content[1].type,'image');
    assert(!audit.isError,audit.content[0].text);
    const {revision}=JSON.parse((await production('video_proposal')).content[0].text);
    assert.equal((await production('video_apply',{revision})).details.saved,false);
    assert.equal(await frame(),staged);
    await main.click('#undo');
    assert.equal(await frame(),original);
    assert(!fs.readFileSync(path.join(out,'甲 工程','vidbricks-project.json'),'utf8').includes('new-sku'));
    await main.click('#hits [data-hit="scene:title"]:not(.outline)');
    const snap=await studio.layers(scope);
    assert(snap.selection.includes('scene:title'));
    const request={...scope,revision:snap.revision,operations:[{op:'text',id:'scene:title',value:'同窗精修'}]};
    await assert.rejects(studio.apply(request),/预览/);
    await studio.preview(request);
    await assert.rejects(studio.apply({...request,operations:[{...request.operations[0],value:'另一份'}]}),/预览/);
    await assert.rejects(studio.apply({...request,windowId:b.windows[0].windowId}),/windowId/);
    await assert.rejects(studio.apply({...request,project:b.id,windowId:b.windows[0].windowId}),/变化/);
    assert.equal((await studio.apply(request)).saved,false);
    await main.waitForFunction(()=>document.querySelector('[data-demo-title]')?.textContent==='同窗精修');
    await assert.rejects(studio.apply(request),/变化/);
    assert.equal(await other.$eval('[data-demo-title]',e=>e.textContent),'设计展厅');
    const after=await studio.layers(scope);
    const stale={...request,revision:after.revision,operations:[{...request.operations[0],value:'草稿过期'}]};
    await studio.preview(stale);
    await main.click('#undo');
    await assert.rejects(studio.apply(stale),/变化/);
    await main.click('#redo');
    await main.click('#save');
    await main.waitForFunction(()=>document.querySelector('#status').textContent==='已保存');
    const saved=fs.readFileSync(path.join(out,'甲 工程','vidbricks-refine.json'),'utf8');
    assert(saved.includes('同窗精修'));
    assert(!fs.readFileSync(path.join(out,'乙 工程','vidbricks-refine.json'),'utf8').includes('同窗精修'));
    assert.deepEqual(errors,[]);
    await main.screenshot({path:path.join(out,'updated.png')});
    fs.writeFileSync(path.join(out,'report.json'),JSON.stringify({projects:list.length,windows:windows.length,
      selection:snap.selection,previewRequired:true,otherWindowUnchanged:true,staleRejected:true,undoRedoSave:true,errors},null,2));
    console.log(out);
  });
} finally {
  for (const {child,code} of projects) {
    if(child.connected)child.disconnect();
    await code;
  }
  // Stop only the daemon created inside our disposable home and port.
  if (fs.existsSync(path.join(env.VIDBRICKS_HOME,'daemon.json'))) spawnSync(process.execPath,[cli,'stop'],{env});
}
