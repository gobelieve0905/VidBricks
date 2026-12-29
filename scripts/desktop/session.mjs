import assert from 'node:assert/strict';
import {spawn,execFileSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import net from 'node:net';
import {once} from 'node:events';
import {createInterface} from 'node:readline';
import {pathToFileURL} from 'node:url';

// Only the installed release runs in this test. The supplied standard project
// and any existing user profiles remain read-only.
export async function desktop(standard,exercise) {
  const resources=path.resolve(standard,'..'),agent=path.join(resources,'agent');
  const node=path.join(resources,'runtime',process.platform==='win32'?'node.exe':'node');
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),'vidbricks-studio-'));
  const directory=path.join(temp,'样片 编辑');
  const reserve=net.createServer().listen(0,'127.0.0.1');
  await once(reserve,'listening');
  const env={...process.env,HOME:temp,USERPROFILE:temp,VIDBRICKS_HOME:path.join(temp,'state'),
    VIDBRICKS_SYSTEM_PI:'off',VIDBRICKS_PORT:String(reserve.address().port),VIDBRICKS_LANGUAGE:'zh',
    VIDBRICKS_WORKSPACE_TRANSPORT:'loopback',npm_config_offline:'true',NODE_PATH:'',NODE_OPTIONS:''};
  delete env.VIDBRICKS_PI;
  delete env.VIDBRICKS_AGENT;
  await new Promise(resolve=>reserve.close(resolve));
  const loaded=name=>import(pathToFileURL(path.join(agent,name)).href);
  // Preserve the prepared renderer when the child switches to an isolated HOME.
  const {toolCache,shellPath}=await loaded('scripts/render/prepare.mjs');
  env.VIDBRICKS_TOOL_CACHE=toolCache();
  const shell=shellPath();
  if(shell&&!shell.startsWith(env.VIDBRICKS_TOOL_CACHE+path.sep))env.VIDBRICKS_SHELL=shell;
  const {withPage}=await loaded('scripts/render/browser.mjs');
  const cli=path.join(agent,'bin.mjs');
  const errors=[];
  const out=process.env.VIDBRICKS_REPORT||process.env.RUNNER_TEMP||temp;
  fs.mkdirSync(out,{recursive:true});
  const run=(...args)=>execFileSync(node,[cli,...args],{cwd:directory,env,timeout:240000,encoding:'utf8'});
  async function open(fn) {
    const child=spawn(node,['workspace.mjs','open',directory],{cwd:resources,env,stdio:['pipe','pipe','inherit']});
    const closed=once(child,'exit');
    const timer=setTimeout(()=>child.stdin.end(),180000);
    let finished=false;
    try {
      for await(const line of createInterface({input:child.stdout})){
        const data=JSON.parse(line);
        if(data.error)throw Error(data.error);
        if(!data.ready)continue;
        await withPage({script:'window.seekFrame=()=>{}',job:{scene:{width:1440,height:940}}},async({page})=>{
          page.on('pageerror',e=>errors.push(e.message));
          page.setDefaultTimeout(15000);
          const ready=()=>page.waitForFunction(()=>window.vidbricks&&document.body.dataset.frame===String(window.vidbricks.playback().frame));
          const show=async()=>{
            // The offline renderer disables CDP network events. A navigation
            // may not have a response object, so verify the visible editor.
            if(page.url()===data.ready)await page.reload();
            else await page.goto(data.ready);
            await ready();
            assert.equal(new URL(page.url()).origin,new URL(data.ready).origin);
          };
          const shadow=async (host,selector)=>{
            const h=await page.evaluateHandle((id,sel)=>document.getElementById(id).shadowRoot.querySelector(sel),host,selector);
            assert(h.asElement(),host+' '+selector);
            return h.asElement();
          };
          const panel=s=>shadow('panel',s),tree=s=>shadow('agent-layers',s);
          const shot=name=>page.screenshot({path:path.join(out,'studio-preview-'+name+'.png')});
          const drag=async(el,dx,dy=0,abort=false)=>{
            const box=await el.boundingBox();
            assert(box,'Expected visible drag target');
            const x=box.x+box.width/2,y=box.y+box.height/2;
            await page.mouse.move(x,y);await page.mouse.down();
            await page.mouse.move(x+dx,y+dy,{steps:10});
            if(abort)await page.keyboard.press('Escape');
            await page.mouse.up();await ready();
          };
          try {await fn({page,show,ready,panel,tree,shot,drag});assert.deepEqual(errors,[]);}
          catch(error){await shot('failure').catch(()=>{});throw error;}
        });
        finished=true;
        return;
      }
      throw Error('Editor not ready');
    }finally{
      child.stdin.end();clearTimeout(timer);
      const [code]=await closed;
      if(finished)assert.equal(code,0);
    }
  }
  try {
    fs.cpSync(standard,directory,{recursive:true,filter:file=>!['node_modules','exports','.vidbricks'].includes(path.basename(file))});
    await exercise({loaded,run,open,directory,out});
  }finally{
    try{run('stop');}catch{/* The agent may not have started. */}
    await fs.promises.rm(temp,{recursive:true,force:true,maxRetries:10,retryDelay:250});
  }
}
