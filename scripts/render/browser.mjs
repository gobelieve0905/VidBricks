import {respond} from './serve.mjs';
import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import {shellPath,shellIdentity} from './prepare.mjs';
import path from 'node:path';
import http from 'node:http';
import {setTimeout as delay} from 'node:timers/promises';
import puppeteer from 'puppeteer-core';
import {assertRendererIdentity,assertUsableRendererIdentity} from './renderer-contract.mjs';

const memoryOrigin='https://vidbricks.invalid';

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
  protocolTimeout,pipe=true,extraArgs=[],networkEnabled=false}={}) {
  if(typeof shell!=='string'||!/^chrome-headless-shell(\.exe)?$/.test(path.basename(shell)))
    throw Error('无效的离线渲染器');
  const args=['--force-color-profile=srgb'];
  if(offlineFrames)args.push('--disable-frame-rate-limit');
  if(networkBlocked)args.push('--proxy-server=http://127.0.0.1:0','--proxy-bypass-list=<-loopback>',
    '--host-resolver-rules=MAP * ~NOTFOUND','--disable-background-networking');
  else if(isolatedProxy)args.push('--proxy-server=http://127.0.0.1:0','--proxy-bypass-list=<-loopback>;'+isolatedProxy);
  args.push(...extraArgs);
  return {...(protocolTimeout?{protocolTimeout}:{}),executablePath:shell,headless:'shell',networkEnabled,
    ...(pipe?{pipe:true}:{}),...(Number.isSafeInteger(width)&&Number.isSafeInteger(height)?
      {defaultViewport:{width,height,deviceScaleFactor:1}}:{}),args};
}

function pageDocument() {
  return '<!doctype html><meta charset="utf-8"><style>body{margin:0;overflow:hidden}</style>'+
    '<div id="stage"></div><script type="module" src="/app.js"></script>';
}

function routeData(pathname,script,job,assets) {
  return (pathname==='/'||pathname==='/index.html')?['text/html',pageDocument()]:
    pathname==='/app.js'?['text/javascript',script]:pathname==='/input.json'?['application/json',JSON.stringify(job)]:assets.get(pathname);
}

// Serve only the explicit in-memory input and assets over the legacy loopback path.
async function serveLoopback(script,job,assets,receive) {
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
  return {kind:'loopback-http',url:'http://127.0.0.1:'+server.address().port,attach:async()=>{},stop(){
    server.close();server.closeAllConnections();
  }};
}

function memoryRequest(request,url,body) {
  const headers=Object.fromEntries(Object.entries(request.headers()).map(([key,value])=>[key.toLowerCase(),value]));
  if(body)headers['content-length']=String(body.length);
  return {method:request.method(),url:url.pathname+url.search,headers,
    async *[Symbol.asyncIterator](){if(body?.length)yield body;}};
}

function memoryResponse() {
  let status=200,headers={},body=Buffer.alloc(0);
  return {writeHead(code,extra={}){status=code;headers={...headers,...extra};},end(value=''){body=Buffer.isBuffer(value)?value:Buffer.from(value);},
    result(){return {status,headers,body};}};
}

let rendererLaunchTail=Promise.resolve();
export async function launchRenderer(options){
  // Starting two headless shells at the same time can exceed the process or
  // shared-memory allowance of a managed sandbox. Serialize only launches.
  // Rendering pages remains concurrent once their browser processes exist.
  const previous=rendererLaunchTail;
  let release;
  rendererLaunchTail=new Promise(resolve=>{release=resolve;});
  await previous;
  try {
    try{return await puppeteer.launch(options);}
    catch(error){
      // Some managed sandboxes block Chromium's zygote even though the renderer
      // itself is available. Retry a single-process launch without changing the
      // normal multi-process profile on unrestricted hosts.
      if(!/Target(?:\.setDiscoverTargets| closed)|TargetCloseError/i.test(String(error?.message??error)))throw error;
      return puppeteer.launch({...options,args:[...(options.args??[]),'--no-zygote','--single-process']});
    }
  } finally { release(); }
}

const targetClosed = error => /Target(?:\.setDiscoverTargets| closed)|TargetCloseError/i.test(String(error?.message??error));

// A browser page still sees ordinary same-origin URLs, while Puppeteer answers
// every request in memory. No TCP listener or external network is involved.
async function serveMemory(script,job,assets,receive) {
  const cleanups=new Set();
  return {kind:'memory-pipe',url:memoryOrigin+'/',async attach(page){
    await page.evaluateOnNewDocument(()=>{window.__vidbricksMemoryPipe=true;});
    await page.setRequestInterception(true);
    const handler=async request=>{
      const url=new URL(request.url());
      if(url.origin!==memoryOrigin){await request.abort('blockedbyclient').catch(()=>{});return;}
      try {
        const encoded=request.headers()['x-vb-memory-base64']==='1';
        const posted=request.postData();
        const body=posted===undefined?undefined:encoded?Buffer.from(posted,'base64'):Buffer.from(posted,'binary');
        const req=memoryRequest(request,url,body);
        const isPost=request.method()==='POST';
        if(isPost&&receive){
          const response=memoryResponse();
          await receive(req,response);
          const result=response.result();
          await request.respond({status:result.status,headers:result.headers,body:result.body});
          return;
        }
        const response=memoryResponse();
        const data=routeData(url.pathname,script,job,assets);
        if(!data){response.writeHead(404);response.end();}
        else {
          if(data[0]==='text/html'&&(job.isolated||job.controlAudit||job.manifest?.art?.startsWith('src/ai-')))
            response.writeHead(200,{'Content-Security-Policy':"default-src 'none'; script-src 'self'; connect-src 'self'; style-src 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; font-src 'self' data: blob:; base-uri 'none'; form-action 'none'"});
          respond(req,response,data);
        }
        const result=response.result();
        await request.respond({status:result.status,headers:result.headers,body:result.body});
      } catch(error) {
        await request.respond({status:500,headers:{'content-type':'text/plain'},body:String(error?.message??error)}).catch(()=>{});
      }
    };
    page.on('request',handler);
    const detach=()=>page.off('request',handler);
    cleanups.add(detach);
    return detach;
  },stop(){for(const clean of cleanups)clean();cleanups.clear();}};
}

export async function createRenderTransport({script,job,assets=new Map(),receive,transport}={}) {
  // Keep existing callers on the loopback transport. The in-memory transport
  // is opt-in until every caller has supplied a matching page origin.
  const requested=transport??process.env.VIDBRICKS_RENDER_TRANSPORT??'loopback-http';
  if(requested==='memory-pipe')return serveMemory(script,job,assets,receive);
  if(requested==='loopback-http'){
    try{return await serveLoopback(script,job,assets,receive);}
    catch(error){
      if(['EPERM','EACCES','EADDRNOTAVAIL'].includes(error?.code))return serveMemory(script,job,assets,receive);
      throw error;
    }
  }
  throw Error('未知渲染传输模式 '+requested);
}

// The entry module must implement async seekFrame(frame) and set body.dataset.frame.
export async function openPage(browser,url,viewport,transport){
  const page=await browser.newPage();
  let detach;
  try{
    detach=await transport?.attach(page);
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
    detach?.();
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

export async function withPage({script,job,assets=new Map(),receive,offlineFrames=false,session,secondPage=false,transport:requestedTransport},run){
  const {shell,shellInfo}=checkedRenderer(job);
  const {width,height}=job.scene;
  const server=await createRenderTransport({script,job,assets,receive,transport:requestedTransport});
  let browser,context,entry,partner,completed=false;
  const isolated=job.isolated||job.controlAudit||job.manifest?.art?.startsWith('src/ai-');
  // Restricted jobs pin their own ephemeral proxy origin on the command line.
  // The headless shell shipped for restricted/offline runs cannot create a
  // second browser context reliably. Memory-pipe pages still reuse the browser's
  // default context, which is already private to the pooled process.
  const pool=!isolated&&['export','preview','check'].includes(job.mode)?session:undefined;
  const separateContext=server.kind==='loopback-http';
  const start=performance.now();
  let page,videoPeer;
  try{
    // Avoid duplicating large pixel uploads in DevTools network events.
    const key=JSON.stringify([shell,shellInfo.sha256,offlineFrames,job.mode]);
    // Each process owns its compositor. Sharing the GPU service can queue
    // screenshots even for pages in separate browser contexts.
    if(secondPage&&secondPage!=='video'&&!isolated&&offlineFrames){
      partner=(async()=>{
        const peer=await launchRenderer(rendererLaunchOptions({shell,width,height,offlineFrames,
          networkEnabled:server.kind==='memory-pipe'}));
        try{return {browser:peer,page:await openPage(peer,server.url,undefined,server),version:await peer.version()};}
        catch{await peer.close();}
      })().catch(()=>undefined);
    }
    entry=await pool?.take(key);
    if(entry){
      browser=entry.browser;
      try{if(separateContext)context=await browser.createBrowserContext();}
      catch{
        // Retry only before any project code has run.
        await browser.close().catch(()=>{});
        entry=browser=undefined;
      }
    }
    const browserOptions=rendererLaunchOptions({shell,width,height,offlineFrames,
      protocolTimeout:isolated?30000:undefined,isolatedProxy:isolated&&server.kind==='loopback-http'?server.url:undefined,
      networkEnabled:server.kind==='memory-pipe'});
    browser??=await launchRenderer(browserOptions);
    if(pool&&!context&&separateContext)context=await browser.createBrowserContext();
    // A built-in video export can overlap two independent source clocks
    // without starting another browser or GPU service. Both pages belong
    // to the per-job context, which is discarded even for a warm session.
    const open=(target,viewport=pool?job.scene:undefined)=>openPage(target??context??browser,server.url,viewport,server);
    let pages;
    try {
      pages=await Promise.all([open(),
        secondPage==='video'&&!isolated&&offlineFrames?open().catch(()=>undefined):undefined]);
    } catch(error) {
      // A warm Chromium process can report connected while its target service
      // is already closing. Recreate only that process and retry page creation
      // once. Project code and the in-memory transport have not run yet.
      if(!targetClosed(error))throw error;
      await context?.close().catch(()=>{});
      await browser?.close().catch(()=>{});
      entry=undefined;context=undefined;
      browser=await launchRenderer({...browserOptions,args:[...(browserOptions.args??[]),'--no-zygote','--single-process']});
      if(pool&&separateContext)context=await browser.createBrowserContext();
      pages=await Promise.all([open(),
        secondPage==='video'&&!isolated&&offlineFrames?open().catch(()=>undefined):undefined]);
    }
    [page,videoPeer]=pages;
    const browserVersion=await browser.version();
    const browserVersionNumber=browserVersion.match(/\b\d+\.\d+\.\d+\.\d+\b/)?.[0]??null;
    if(shellInfo.version&&browserVersionNumber&&shellInfo.version!==browserVersionNumber)
      throw Error('浏览器版本已变化 '+shellInfo.version+' / '+browserVersionNumber);
    const info={browser:browserVersion,reused:!!entry,renderer:{shell:{...shellInfo,browserVersion}},readyMs:Math.round(performance.now()-start)};
    const other=await partner;
    await run({page,info:{...info,transport:server.kind},peer:videoPeer??(other?.version===browserVersion?other.page:undefined),openPage:open});
    await page?.close().catch(()=>{});
    await videoPeer?.close().catch(()=>{});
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
