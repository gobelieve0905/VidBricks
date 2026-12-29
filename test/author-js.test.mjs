import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {PNG} from 'pngjs';
import {shellPath} from '../scripts/render/prepare.mjs';
import {runScript} from '../src/author-js.mjs';
import {rendererLaunchOptions} from '../scripts/render/browser.mjs';

const shell=shellPath();
const offline={skip:shell&&fs.existsSync(shell)?false:'未安装独立的离线渲染工具'};
const MiB=1024*1024;

test('author-js 与代码视频渲染共用浏览器启动契约',()=>{
  const shell=process.platform==='win32'?'C:/tools/chrome-headless-shell.exe':'/tools/chrome-headless-shell';
  const render=rendererLaunchOptions({shell,width:320,height:180});
  const author=rendererLaunchOptions({shell,networkBlocked:true,pipe:true,protocolTimeout:40000,
    extraArgs:['--disable-gpu','--js-flags=--max-old-space-size=128']});
  assert.equal(render.executablePath,author.executablePath);
  assert.equal(render.headless,author.headless);
  assert.equal(render.networkEnabled,author.networkEnabled);
  assert.ok(render.args.includes('--force-color-profile=srgb'));
  assert.ok(author.args.includes('--force-color-profile=srgb'));
  assert.ok(author.args.includes('--host-resolver-rules=MAP * ~NOTFOUND'));
  assert.ok(author.args.includes('--disable-gpu'));
  assert.deepEqual(render.defaultViewport,{width:320,height:180,deviceScaleFactor:1});
  assert.equal(author.pipe,true);
  assert.equal(render.pipe,true);
});

function workspace(t){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'vb-js-test-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true,maxRetries:3}));
  const root=path.join(dir,'session');
  for(const area of ['assets','project','work'])fs.mkdirSync(path.join(root,area),{recursive:true});
  fs.writeFileSync(path.join(root,'project/scene.json'),'{"duration":59,"fps":30}');
  fs.writeFileSync(path.join(root,'assets/sku.txt'),'彩球');
  const run=(source,options)=>runScript({root,language:'javascript',source,...options});
  return {root,dir,run};
}

test('脚本错误提示给出语法位置和工作区读取方法，失败不提交文件',offline,async t=>{
  const {run,root}=workspace(t);
  const syntax=await run('return {x: 1, y: };');
  assert.match(syntax.stderr,/inline\.js.*⟦此处⟧/);
  const missing=await run('await vb.writeText("work/out.txt","x"); return scene.duration;');
  assert.match(missing.stderr,/scene is not defined.*project\/scene.json/);
  assert(!fs.existsSync(path.join(root,'work/out.txt')));
  const fixed=await run('return JSON.parse(await vb.readText("project/scene.json")).duration;');
  assert.equal(fixed.result,59);
});

test('拒绝模块导入、无效参数和不支持的运行时',async t=>{
  const {run}=workspace(t);
  for(const language of ['javascript','typescript']){
    for(const source of ['import module from "fs"','return await import("fs")']){
      const result=await run(source,{language});
      assert.equal(result.code,1);
      assert.match(result.stderr,/import/i);
    }
  }
  assert.equal((await run('type T=import("fs")',{language:'typescript'})).code,1);
  assert.equal((await run('return 1',{language:'node'})).code,1);
  assert.equal((await run('return 1',{args:'not an array'})).code,1);
  assert.equal((await run(' '.repeat(2*MiB+1))).code,1);
  await assert.rejects(run('return 1',{signal:AbortSignal.abort()}),{name:'AbortError'});
});

test('TypeScript 顶层 await、参数、按需读取素材、写入和再次读取工作稿',offline,async t=>{
  const {run,root}=workspace(t);
  const response=await run(`
    type Settings={fps:number,duration:number};
    const scene:Settings=JSON.parse(await vb.readText('project/scene.json'));
    const name:string=await vb.readText('assets/sku.txt');
    const frames=scene.fps*scene.duration;
    console.log(name,frames);
    console.warn(vb.args[0]);
    await Promise.all([
      vb.writeText("work/分层/scene.json",JSON.stringify({name,frames})),
      vb.writeText("work/empty","")
    ]);
    const contents=await vb.readText("work/分层/scene.json");
    return [await vb.list(),await vb.list('work'),await vb.list('work/分层'),JSON.parse(contents)];
  `,{language:'typescript',args:['自选帧']});
  assert.deepEqual(response,{code:0,stdout:'彩球 1770\n',stderr:'自选帧\n',
    result:[['assets','project','work'],['empty','分层'],['scene.json'],{name:'彩球',frames:1770}]});
  assert.equal(fs.readFileSync(path.join(root,'work/分层/scene.json'),'utf8'),'{"name":"彩球","frames":1770}');
  assert.equal(fs.statSync(path.join(root,'work/empty')).size,0);
  const js=await run('await vb.writeText("work/empty",await vb.readText("work/分层/scene.json"));');
  assert.deepEqual(js,{code:0,stdout:'',stderr:''});
  assert.equal(fs.readFileSync(path.join(root,'work/empty'),'utf8'),'{"name":"彩球","frames":1770}');
});

test('按偏移量读取超过 128 MiB 的原片，跨多个传输块写回工作区',offline,async t=>{
  const {run,root}=workspace(t);
  const video=path.join(root,'assets/video.bin');
  const fd=fs.openSync(video,'wx');
  try{fs.writeSync(fd,Buffer.from([8,9,10]),0,3,129*MiB);}
  finally{fs.closeSync(fd);}
  const result=await run(`
    const m=1024*1024;
    const file="assets/video.bin";
    const sample=await vb.readBytes(file,128*m,2*m);
    const bytes=await vb.writeBytes("work/sample.bin",sample);
    const tail=await vb.readBytes("work/sample.bin",m,10);
    const end=await vb.readBytes(file,129*m+3,8);
    await vb.writeBytes("work/pair",tail.subarray(1));
    const errors=[];
    for(const range of [[],[-1],[0,-1],[0,0.5],[130*m,1]]){
      try{await vb.readBytes(file,...range);}
      catch(e){errors.push(e.message);}
    }
    return {bytes,tail:[...tail],end:end.length,errors};
  `);
  assert.equal(result.code,0,result.stderr);
  assert.equal(result.result.bytes,MiB+3);
  assert.deepEqual(result.result.tail,[8,9,10]);
  assert.equal(result.result.end,0);
  assert.equal(result.result.errors.length,5);
  assert.match(result.result.errors[0],/128 MiB/);
  assert.deepEqual(fs.readFileSync(path.join(root,'work/pair')),Buffer.from([9,10]));
  assert.equal(fs.statSync(path.join(root,'work/sample.bin')).size,MiB+3);
});

test('独立 Worker 可用离屏画布生成可检验的图片，无网络、宿主及持久化接口',offline,async t=>{
  const {run,root}=workspace(t);
  const out=await run(`
    const canvas=new OffscreenCanvas(12,6);
    const ctx=canvas.getContext('2d');
    ctx.fillStyle='#3d82a6';
    ctx.fillRect(2,3,2,2);
    const image=await canvas.convertToBlob({type:'image/png'});
    await vb.writeBytes("work/preview.png",await image.arrayBuffer());
    return ['document','window','process','require','fetch','XMLHttpRequest','WebSocket','EventSource',
      'Worker','SharedWorker','importScripts','navigator','BroadcastChannel','indexedDB',
      'localStorage','caches','postMessage','vbIO'].filter(k=>k in globalThis);
  `);
  assert.deepEqual(out,{code:0,stdout:'',stderr:'',result:[]});
  const png=PNG.sync.read(fs.readFileSync(path.join(root,'work/preview.png')));
  assert.deepEqual([png.width,png.height],[12,6]);
  assert.deepEqual([...png.data.subarray(0,4)],[0,0,0,0]);
  const i=4*(3*12+2);
  assert.deepEqual([...png.data.subarray(i,i+4)],[61,130,166,255]);
});

test('相对路径、绝对路径、链接与设备名称均不能越界，素材和工程只读',offline,async t=>{
  const {run,dir,root}=workspace(t);
  const outside=path.join(dir,'outside'),privateFile=path.join(outside,'private');
  fs.mkdirSync(outside);
  fs.writeFileSync(privateFile,'private');
  fs.symlinkSync(outside,path.join(root,'work/alias'),process.platform==='win32'?'junction':'dir');
  fs.linkSync(privateFile,path.join(root,'assets/duplicate'));
  const paths=['../outside/private','work/../../outside/private','assets/duplicate','work/alias/private',
    'work//bad','work/./bad','work/.studio.json','work/prn.txt','work/CON','work/stream:fake',
    'work/x.','work/.. /bad','work/path\\file','/work/file','C:/work/file',privateFile];
  const out=await run(`
    const unexpected=[];
    for(const key of vb.args){
      try{await vb.readText(key);unexpected.push(key);}catch{}
      try{await vb.writeText(key,'changed');unexpected.push(key);}catch{}
    }
    for(const key of ['project/scene.json','assets/sku.txt']){
      try{await vb.writeText(key,'changed');unexpected.push(key);}catch{}
    }
    try{await vb.list('work/alias');unexpected.push('list');}catch{}
    return [unexpected,await vb.list('work'),await vb.list('assets')];
  `,{args:paths});
  assert.deepEqual(out,{code:0,stdout:'',stderr:'',result:[[],[],['sku.txt']]});
  assert.equal(fs.readFileSync(privateFile,'utf8'),'private');
  assert.equal(fs.readFileSync(path.join(root,'project/scene.json'),'utf8'),'{"duration":59,"fps":30}');
  assert.equal(fs.readFileSync(path.join(root,'assets/sku.txt'),'utf8'),'彩球');
});

test('运行失败、过量输出和写入超限均丢弃暂存修改',offline,async t=>{
  const {run,root}=workspace(t);
  const before='await vb.writeText("work/scene.json","temporary");';
  for(const [source,pattern] of [
    ['throw Error("stop");',/stop/],
    ['console.log("x".repeat(1024*1024));',/1 MiB/],
    ['return "x".repeat(1024*1024);',/1 MiB/],
    ['await vb.writeBytes("work/large",new Uint8Array(32*1024*1024+1));',/32 MiB/]
  ]){
    const result=await run(before+source);
    assert.equal(result.code,1);
    assert.match(result.stderr,pattern);
    assert.deepEqual(fs.readdirSync(path.join(root,'work')),[]);
  }
});

test('时间限制可终止死循环，主动取消不保留部分结果，后续运行可用',offline,async t=>{
  const {root,run}=workspace(t);
  const source='await vb.writeText("work/incomplete","tmp");while(true){}';
  const timed=await run(source,{timeoutMs:200});
  assert.equal(timed.code,124,timed.stderr);
  assert.match(timed.stderr,/超时/);
  const controller=new AbortController();
  const timer=setTimeout(()=>controller.abort(Error('cancelled')),500);
  try{await assert.rejects(run(source,{signal:controller.signal}),/cancelled/);}
  finally{clearTimeout(timer);}
  assert.deepEqual(fs.readdirSync(path.join(root,'work')),[]);
  assert.deepEqual(await run('return 42'),{code:0,stdout:'',stderr:'',result:42});
});
