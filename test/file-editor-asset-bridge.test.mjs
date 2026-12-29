import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileEditorHtml} from '../src/file-http-browser.mjs';
import {shellPath} from '../scripts/render/prepare.mjs';
import {rendererLaunchOptions,launchRenderer} from '../scripts/render/browser.mjs';

// The native WKWebView/WebView2 host answers these messages over memory. The
// browser test keeps that contract while avoiding a loopback listener.
test('桌面文件页面等待内置 WebView 素材响应后再解码图片', {timeout: 120000, skip: !shellPath()}, async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'vidbricks-file-page-'));
  const pagePath=path.join(root,'index.html');
  const script=`const image=new Image();image.id='asset-probe';document.body.append(image);image.src='/assets/photo.png';await image.decode();window.__assetProbe={width:image.naturalWidth,height:image.naturalHeight};`;
  fs.writeFileSync(pagePath,fileEditorHtml({token:'a'.repeat(64),claimEditor:'()=>true',script}));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const browser=await launchRenderer(rendererLaunchOptions({shell:shellPath(),width:800,height:600}));
  t.after(()=>browser.close());
  const page=await browser.newPage();
  const errors=[];
  page.on('pageerror',error=>errors.push(String(error?.message??error)));
  await page.evaluateOnNewDocument(()=>{
    const listeners=[];
    const webview={
      addEventListener(name,listener){if(name==='message')listeners.push(listener);},
      postMessage(raw){
        const request=JSON.parse(raw);
        const pathname=new URL(request.url,'vidbricks://editor').pathname;
        let body='',headers={};
        if(pathname==='/version')body=btoa(JSON.stringify({version:'test'}));
        else if(pathname==='/assets/photo.png'){
          body='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
          headers={'content-type':'image/png'};
        }
        setTimeout(()=>{
          const result=JSON.stringify({id:request.id,ok:true,status:200,headers,body});
          for(const listener of listeners)listener({data:result});
        },25);
      }
    };
    const chrome=window.chrome&&typeof window.chrome==='object'?window.chrome:{};
    try{Object.defineProperty(chrome,'webview',{value:webview,configurable:true});}catch{chrome.webview=webview;}
    try{Object.defineProperty(window,'chrome',{value:chrome,configurable:true});}catch{window.chrome=chrome;}
  });
  await page.goto('file://'+pagePath);
  await page.waitForFunction(()=>window.__assetProbe,{timeout:10000});
  assert.deepEqual(await page.evaluate(()=>window.__assetProbe),{width:1,height:1});
  assert.deepEqual(errors,[]);
});
