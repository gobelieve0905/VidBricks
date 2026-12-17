import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import puppeteer from 'puppeteer-core';

const cache=process.env.PLAYWRIGHT_BROWSERS_PATH||path.join(
  process.env.LOCALAPPDATA||os.homedir(),process.platform==='darwin'?'Library/Caches/ms-playwright':
    process.platform==='win32'?'ms-playwright':'.cache/ms-playwright');
const shell=process.env.P0_SHELL||fs.globSync('chromium_headless_shell-*/**/chrome-headless-shell{,.exe}',
  {cwd:cache}).map(n=>path.join(cache,n)).sort().at(-1);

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
    const headers={'content-type':data[0],'cache-control':'no-store'};
    // Chromium needs a seekable byte source for paused <video> and <audio>.
    if (/^(video|audio)\//.test(data[0]) && Buffer.isBuffer(data[1])) {
      const size=data[1].length;
      headers['accept-ranges']='bytes';
      const range=/^bytes=(\d+)-(\d*)$/.exec(req.headers.range??'');
      if (range) {
        const start=Number(range[1]), end=range[2]?Math.min(Number(range[2]),size-1):size-1;
        if (start>end) {
          res.writeHead(416,{'content-range':'bytes */'+size});
          res.end();
          return;
        }
        res.writeHead(206,{...headers,'content-range':'bytes '+start+'-'+end+'/'+size,
          'content-length':end-start+1});
        res.end(data[1].subarray(start,end+1));
        return;
      }
      headers['content-length']=size;
    }
    res.writeHead(200,headers);
    res.end(data[1]);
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

export async function withPage({script,job,assets=new Map(),receive},run){
  if(!shell||!/^chrome-headless-shell(\.exe)?$/.test(path.basename(shell))||!fs.statSync(shell).isFile())
    throw Error('Set P0_SHELL to a dedicated Chromium headless shell');
  const {width,height}=job.scene;
  const server=await serve(script,job,assets,receive);
  let browser;
  const start=performance.now();
  try{
    // Avoid duplicating large pixel uploads in DevTools network events.
    browser=await puppeteer.launch({executablePath:shell,headless:'shell',networkEnabled:false,
      defaultViewport:{width,height,deviceScaleFactor:1},args:['--force-color-profile=srgb']});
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
