import {respond} from './serve.mjs';
import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import {shellPath} from './prepare.mjs';
import path from 'node:path';
import http from 'node:http';
import puppeteer from 'puppeteer-core';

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
export async function openPage(browser,url){
  const page=await browser.newPage();
  await page.goto(url);
  await page.waitForFunction(()=>typeof window.seekFrame==='function',{timeout:15000});
  return page;
}

export async function withPage({script,job,assets=new Map(),receive,offlineFrames=false},run){
  const shell=shellPath();
  if(!shell||!/^chrome-headless-shell(\.exe)?$/.test(path.basename(shell))||!fs.statSync(shell,{throwIfNoEntry:false})?.isFile())
    throw Error('请在工程库的「插件与工具」里准备离线渲染，或运行 vidbricks prepare');
  const {width,height}=job.scene;
  const server=await serve(script,job,assets,receive);
  let browser;
  const start=performance.now();
  try{
    // Avoid duplicating large pixel uploads in DevTools network events.
    browser=await puppeteer.launch({...((job.isolated||job.controlAudit||job.manifest?.art?.startsWith('src/ai-'))?{protocolTimeout:30000}:{}),executablePath:shell,headless:'shell',networkEnabled:false,
      defaultViewport:{width,height,deviceScaleFactor:1},args:['--force-color-profile=srgb',
        // Offline frames are driven by seekFrame, never by monitor refresh.
        ...(offlineFrames?['--disable-frame-rate-limit']:[]),
        ...((job.isolated||job.controlAudit||job.manifest?.art?.startsWith('src/ai-'))?['--proxy-server=http://127.0.0.1:0','--proxy-bypass-list=<-loopback>;'+server.url]:[])]});
    const page=await openPage(browser,server.url);
    const info={browser:await browser.version(),readyMs:Math.round(performance.now()-start)};
    await run({page,info});
  }finally{
    try{if(browser)await browser.close()}
    finally{server.stop()}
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
