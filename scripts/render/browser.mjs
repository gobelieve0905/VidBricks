import {respond} from './serve.mjs';
import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import {shellPath,shellIdentity} from './prepare.mjs';
import path from 'node:path';
import http from 'node:http';
import {setTimeout as delay} from 'node:timers/promises';
import puppeteer from 'puppeteer-core';
import {assertRendererIdentity,assertUsableRendererIdentity} from './renderer-contract.mjs';

export function resolveRendererShell(message='请在工程库的「插件与工具」里准备离线渲染，或运行 vidbricks prepare') {
  const shell=shellPath();
  if(!shell||!/^chrome-headless-shell(\.exe)?$/.test(path.basename(shell))||!fs.statSync(shell,{throwIfNoEntry:false})?.isFile())
    throw Error(message);
  return shell;
}

export function checkedRenderer(job) {
  const shell=resolveRendererShell();
  const shellInfo=assertUsableRendererIdentity(shellIdentity(shell),'浏览器渲染器');
  assertRendererIdentity(job.pipeline?.renderer?.identity?.shell,shellInfo,'浏览器渲染器');
  return {shell,shellInfo};
}

// All browser-backed entries use this launch profile. The authoring worker
// can add its stricter network and memory flags while retaining the same
// browser executable, color profile and headless mode as the renderer.
export function rendererLaunchOptions({shell,width,height,offlineFrames=false,isolatedProxy,networkBlocked=false,
  protocolTimeout,pipe=true,extraArgs=[]}={}) {
  if(typeof shell!=='string'||!/^chrome-headless-shell(\.exe)?$/.test(path.basename(shell)))
    throw Error('无效的离线渲染器');
  const args=['--force-color-profile=srgb'];
  if(offlineFrames)args.push('--disable-frame-rate-limit');
  if(networkBlocked)args.push('--proxy-server=http://127.0.0.1:0','--proxy-bypass-list=<-loopback>',
    '--host-resolver-rules=MAP * ~NOTFOUND','--disable-background-networking');
  else if(isolatedProxy)args.push('--proxy-server=http://127.0.0.1:0','--proxy-bypass-list=<-loopback>;'+isolatedProxy);
  args.push(...extraArgs);
  return {...(protocolTimeout?{protocolTimeout}:{}),executablePath:shell,headless:'shell',networkEnabled:false,
    ...(pipe?{pipe:true}:{}),...(Number.isSafeInteger(width)&&Number.isSafeInteger(height)?
      {defaultViewport:{width,height,deviceScaleFactor:1}}:{}),args};
}

// Serve only the explicit in-memory input and assets.
async function serve(script,job,assets,receive) {
  const html='<!doctype html><meta charset="utf-8"><style>body{margin:0;overflow:hidden}</style>'+
    '<div id="stage"></div><script type="module" src="/app.js"></script>';
  const server=http.createServer((req,res)=>{
    if(receive && req.method==='POST' && req.headers.origin==='http://127.0.0.1:'+server.address().port){
      receive(req,res).catch(err=>{res.writeHead(400);res.end(err.message)});
      return;
    }
    const key=req.url.split('?')[0];
    const data=(key==='/'||key==='/index.html')?['text/html',html]:key==='/app.js'?['text/javascript',script]:
      key==='/input.json'?['application/json',JSON.stringify(job)]:assets.get(key);
    if(!data){res.writeHead(404);res.end();return}
    if(data[0]==='text/html'&&(job.isolated||job.controlAudit||job.manifest?.art?.startsWith('src/ai-'))){
      res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self'; connect-src 'self'; style-src 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; font-src 'self' data: blob:; base-uri 'none'; form-action 'none'");
    }
    respond(req,res,data);
  });
  await new Promise((ok,bad)=>server.on('error',bad).listen(0,'127.0.0.1',ok));
  return {url:'http://127.0.0.1:'+server.address().port,stop(){
    server.close();server.closeAllConnections();
  }};
}

// The entry module must implement async seekFrame(frame) and set body.dataset.frame.
export async function openPage(browser,url,viewport){
  const page=await browser.newPage();
  try{
    if(viewport&&(page.viewport()?.width!==viewport.width||page.viewport()?.height!==viewport.height))
      await page.setViewport({width:viewport.width,height:viewport.height,deviceScaleFactor:1});
    // A transient socket allocation failure can precede the first GET.
    // Retry only this local navigation, never the entry module or a frame.
    for(let backoff=100;;backoff*=4){
      try{await page.goto(url);break;}
      catch(error){
        if(backoff>400||!/^http:\/\/127\.0\.0\.1:\d+\/?$/.test(url)||
          error.message!=='net::ERR_NO_BUFFER_SPACE at '+url)throw error;
        await delay(backoff);
      }
    }
    await page.waitForFunction(()=>typeof window.seekFrame==='function',{timeout:15000});
    return page;
  }catch(error){
    await page.close().catch(()=>{});
    throw error;
  }
}

// Serial batch, one warm process. Never retain a page, server, origin or
// project between deliveries. Only take an idle process with the same profile.
export function renderSession({idleMs=15000,maxJobs=24}={}){
  let idle,timer,closed=false;
  async function retire(){
    clearTimeout(timer);
    const old=idle;idle=undefined;
    await old?.browser.close();
  }
  return {
    async take(key){
      if(!closed&&idle?.key===key&&idle.browser.connected){
        clearTimeout(timer);
        const entry=idle;idle=undefined;
        return entry;
      }
      await retire();
    },
    async release(entry){
      if(closed||idle||!entry.browser.connected||entry.jobs>=maxJobs)return entry.browser.close();
      idle=entry;
      timer=setTimeout(()=>void retire().catch(()=>{}),idleMs);
      timer.unref();
    },
    async close(){closed=true;await retire();}
  };
}

export async function withPage({script,job,assets=new Map(),receive,offlineFrames=false,session,secondPage=false},run){
  const {shell,shellInfo}=checkedRenderer(job);
  const {width,height}=job.scene;
  const server=await serve(script,job,assets,receive);
  let browser,context,entry,partner,completed=false;
  const isolated=job.isolated||job.controlAudit||job.manifest?.art?.startsWith('src/ai-');
  // Restricted jobs pin their own ephemeral proxy origin on the command line.
  const pool=!isolated&&['export','preview','check'].includes(job.mode)?session:undefined;
  const start=performance.now();
  try{
    // Avoid duplicating large pixel uploads in DevTools network events.
    const key=JSON.stringify([shell,shellInfo.sha256,offlineFrames,job.mode]);
    // Each process owns its compositor. Sharing the GPU service can queue
    // screenshots even for pages in separate browser contexts.
    if(secondPage&&secondPage!=='video'&&!isolated&&offlineFrames){
      partner=(async()=>{
        const peer=await puppeteer.launch(rendererLaunchOptions({shell,width,height,offlineFrames}));
        try{return {browser:peer,page:await openPage(peer,server.url),version:await peer.version()};}
        catch{await peer.close();}
      })().catch(()=>undefined);
    }
    entry=await pool?.take(key);
    if(entry){
      browser=entry.browser;
      try{context=await browser.createBrowserContext();}
      catch{
        // Retry only before any project code has run.
        await browser.close().catch(()=>{});
        entry=browser=undefined;
      }
    }
    browser??=await puppeteer.launch(rendererLaunchOptions({shell,width,height,offlineFrames,
      protocolTimeout:isolated?30000:undefined,isolatedProxy:isolated?server.url:undefined}));
    if(pool&&!context)context=await browser.createBrowserContext();
    // A built-in video export can overlap two independent source clocks
    // without starting another browser or GPU service. Both pages belong
    // to the per-job context, which is discarded even for a warm session.
    const open=()=>openPage(context??browser,server.url,pool?job.scene:undefined);
    const [page,videoPeer]=await Promise.all([open(),
      secondPage==='video'&&!isolated&&offlineFrames?open().catch(()=>undefined):undefined]);
    const browserVersion=await browser.version();
    const browserVersionNumber=browserVersion.match(/\b\d+\.\d+\.\d+\.\d+\b/)?.[0]??null;
    if(shellInfo.version&&browserVersionNumber&&shellInfo.version!==browserVersionNumber)
      throw Error('浏览器版本已变化 '+shellInfo.version+' / '+browserVersionNumber);
    const info={browser:browserVersion,reused:!!entry,renderer:{shell:{...shellInfo,browserVersion}},readyMs:Math.round(performance.now()-start)};
    const other=await partner;
    await run({page,info,peer:videoPeer??(other?.version===browserVersion?other.page:undefined)});
    await context?.close();
    completed=true;
    entry={browser,key,jobs:(entry?.jobs??0)+1};
  }finally{
    server.stop();
    await (await partner)?.browser.close().catch(()=>{});
    if(completed&&pool)await pool.release(entry);
    else if(browser)await browser.close();
  }
}

export function sampleTree(){
  // Sample the render process and its own descendants, never the user's browser.
  if(process.platform==='win32')return null;
  const rows=execFileSync('ps',['-axo','pid=,ppid=,rss='],{encoding:'utf8'}).trim().split('\n')
    .map(line=>line.trim().split(/\s+/).map(Number));
  const sum=id=>rows.filter(r=>r[1]===id).reduce((n,r)=>n+r[2]+sum(r[0]),0);
  return Math.round((sum(process.pid)+process.memoryUsage().rss/1024)/1024);
}
