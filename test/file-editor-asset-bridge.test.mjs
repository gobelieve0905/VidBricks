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
test('桌面文件页面等待内置 WebView 素材响应后再设置图片源', {timeout: 120000, skip: !shellPath()}, async t=>{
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
    const listeners=[],requests=[];
    const webview={
      addEventListener(name,listener){if(name==='message')listeners.push(listener);},
      postMessage(raw){
        const request=JSON.parse(raw);
        const pathname=new URL(request.url,'vidbricks://editor').pathname;
        let body='',headers={};
        if(pathname==='/version')body=btoa(JSON.stringify({version:'test'}));
        else if(pathname==='/assets/photo.png'){
          body='R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==';
          headers={'content-type':'image/gif'};
        }
        requests.push({pathname,body});
        setTimeout(()=>{
          const result=JSON.stringify({id:request.id,ok:true,status:200,headers,body});
          for(const listener of listeners)listener({data:result});
        },25);
      }
    };
    window.__vidbricksTestWebview=webview;
    window.__vidbricksTestRequests=requests;
  });
  await page.goto('file://'+pagePath);
  await page.waitForFunction(()=>document.querySelector('#vidbricks-file-connect')?.hidden,{timeout:30000});
  await page.evaluate(async()=>{const response=await window.fetch('/assets/photo.png');const bytes=await response.arrayBuffer();const image=new Image();image.id='asset-probe';document.body.append(image);image.src='/assets/photo.png';await window.__vidbricksAssetReady(image);window.__assetProbe={source:image.src,status:response.status,size:bytes.byteLength,type:response.headers.get('content-type')};});
  const probe=await page.evaluate(()=>({probe:window.__assetProbe,requests:window.__vidbricksTestRequests}));
  assert.match(probe.probe.source,/^blob:/);
  assert.equal(probe.probe.status,200);
  assert.equal(probe.probe.type,'image/gif');
  assert.ok(probe.requests.some(row=>row.pathname==='/assets/photo.png'&&row.body.length>0));
  assert.deepEqual(errors,[]);
});
