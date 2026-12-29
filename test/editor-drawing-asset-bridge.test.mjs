import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const shell = (await import('../scripts/render/prepare.mjs')).shellPath();

test('生成自绘沙箱等待素材桥接后再解码内置图片', {timeout: 120000, skip: !shell}, async()=>{
  const {startEditor} = await import('../runtime/editor.mjs');
  const {rendererLaunchOptions,launchRenderer} = await import('../scripts/render/browser.mjs');
  const root = fs.mkdtempSync(path.join(os.tmpdir(),'vidbricks-drawing-bridge-'));
  const directory = path.join(root,'project');
  let editor, browser;
  try {
    fs.cpSync(path.resolve('starter'),directory,{recursive:true});
    const file = path.join(directory,'vidbricks-project.json');
    const manifest = JSON.parse(fs.readFileSync(file,'utf8'));
    const entry = 'src/ai-'+'a'.repeat(32);
    manifest.art = entry+'/index.tsx';
    manifest.components = [{name:'Poster',version:1,props:{},content:{asset:{type:'image',label:'图片',editable:true}}}];
    delete manifest.componentVersions.Ribbon;
    manifest.componentVersions.Poster = 1;
    manifest.compositions[0].objects.push({
      id:'poster',name:'Poster',component:'Poster',pivot:[320,139],size:[110,84],
      content:{asset:{kind:'image',default:'artwork/sunrise.svg',options:[{name:'sunrise',path:'artwork/sunrise.svg'}]}}
    });
    fs.mkdirSync(path.join(directory,entry),{recursive:true});
    fs.writeFileSync(path.join(directory,entry,'art.tsx'),
      "const preload=new Image();preload.src='/assets/artwork/sunrise.svg';void preload.decode();\nexport function Poster({assetUrl}){return <img data-poster src={assetUrl}/>;}\nexport default {Poster};\n");
    fs.writeFileSync(path.join(directory,entry,'index.tsx'),
      "import parts from './art';\nexport default {Poster:parts.Poster};\n");
    fs.writeFileSync(file,JSON.stringify(manifest));

    editor = await startEditor({directory});
    browser = await launchRenderer(rendererLaunchOptions({shell,width:1470,height:840}));
    const page = await browser.newPage();
    const pageErrors=[];
    page.on('pageerror',error=>pageErrors.push(String(error?.message??error)));
    await page.goto(editor.url);
    await page.waitForFunction(()=>window.vidbricks,{timeout:15000});
    const iframe=await page.waitForSelector('#surface iframe',{timeout:15000});
    const frame=await iframe.contentFrame();
    assert(frame,'无法读取生成自绘沙箱');
    await frame.waitForSelector('[data-poster]',{timeout:15000});
    await frame.waitForFunction(()=>{
      const images=[...document.querySelectorAll('img')];
      return images.length>=2&&images.every(image=>image.complete&&image.naturalWidth>0);
    },{timeout:15000});
    const status=await page.$eval('#notice',node=>({hidden:node.hidden,text:node.textContent}));
    assert.equal(status.hidden,true,status.text);
    assert.deepEqual(pageErrors,[]);
  } finally {
    await editor?.close().catch(()=>{});
    await browser?.close().catch(()=>{});
    fs.rmSync(root,{recursive:true,force:true});
  }
});
