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
  const script='';
  const html=fileEditorHtml({token:'a'.repeat(64),claimEditor:'()=>false',script});
  assert.match(html,/const webview=window\.chrome\?\.webview;/);
  fs.writeFileSync(pagePath,html.replace('const webview=window.chrome?.webview;','const webview=window.__vidbricksTestWebview;'));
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
          body='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAIGNIUk0AAHomAACAhAAA+gAAAIDoAAB1MAAA6mAAADqYAAAXcJy6UTwAAAAGYktHRAD/AP8A/6C9p5MAAAAHdElNRQfqDB0IIRn6bxycAAAAJXRFWHRkYXRlOmNyZWF0ZQAyMDI2LTEyLTI5VDA4OjMzOjI1KzAwOjAwXjK5aQAAACV0RVh0ZGF0ZTptb2RpZnkAMjAyNi0xMi0yOVQwODozMzoyNSswMDowMC9vAdUAAAAodEVYdGRhdGU6dGltZXN0YW1wADIwMjYtMTItMjlUMDg6MzM6MjUrMDA6MDB4eiAKAAAADUlEQVQI12P4z8DwHwAFAAH/cpxSZwAAAABJRU5ErkJggg==';
          headers={'content-type':'image/png'};
        }
        setTimeout(()=>{
          const result=JSON.stringify({id:request.id,ok:true,status:200,headers,body});
          for(const listener of listeners)listener({data:result});
        },25);
      }
    };
    window.__vidbricksTestWebview=webview;
  });
  await page.goto('file://'+pagePath);
  await page.waitForFunction(()=>document.querySelector('#vidbricks-file-connect')?.hidden,{timeout:30000});
  await page.evaluate(async()=>{const image=new Image();image.id='asset-probe';document.body.append(image);image.src='/assets/photo.png';await image.decode();window.__assetProbe={width:image.naturalWidth,height:image.naturalHeight};});
  assert.deepEqual(await page.evaluate(()=>window.__assetProbe),{width:1,height:1});
  assert.deepEqual(errors,[]);
});
