import fs from 'node:fs';
import {readLocal,localFolder} from './trial.mjs';
import {saveJson,hash} from '../src/files.mjs';
import http from 'node:http';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash,randomUUID} from 'node:crypto';
import {bundle,root} from './build.mjs';
import {projectArt} from './project-art.mjs';
import {prepare,editionSnapshot} from './host.mjs';
import {mixAudio} from './audio.mjs';
import {deliver} from './delivery.mjs';
import {wave} from '../scripts/render/pcm.mjs';
import {validateRefinement} from '../src/refine-store.mjs';
import {importMedia,listMedia,readMedia} from './media-library.mjs';
import {saveProject} from './src/project.mjs';
import {respond} from '../scripts/render/serve.mjs';

const html = `<!doctype html><html lang="zh-CN"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>VidBricks</title><link rel="icon" type="image/svg+xml" href="/icon.svg"><link rel="stylesheet" href="/editor.css">
<body><main id="workspace"></main><script type="module" src="/editor.js"></script></body></html>`;
const files = ['vidbricks-project.json','vidbricks-refine.json'];

// Keep a last good build while a component or manifest is being written.
async function compile(directory) {

  const iconPath = path.resolve(root,'../assets/vidbricks-icon.svg');
  const icon = fs.readFileSync(iconPath);
  const css = fs.readFileSync(path.join(root,'src/editor/editor.css'),'utf8');
  const first=await prepare({directory});
  const {script,inputs} = await bundle('src/editor/index.mjs',projectArt(directory,first.job.manifest));
  const inputPath=f=>f.startsWith('drawing:')?path.join(directory,f.slice(8)):path.resolve(root,f);
  const {job,registry}=first,assets=new Map(first.assets);
  const snapshots=new Map([[job.scene.id,first]]);
  const paths = new Set([...inputs.filter(f=>!f.includes('node_modules/')).map(inputPath),
    iconPath,path.join(root,'src/editor/editor.css'),...files.map(f=>path.join(directory,f))]);
  for (const scene of job.manifest.compositions) {
    if (scene.id!==job.scene.id) {
      const extra = await prepare({directory,id:scene.id});
      snapshots.set(scene.id,extra);
      for (const [key,entry] of extra.assets) assets.set(key,entry);
    }
  }
  for (const key of assets.keys()) {
    paths.add(path.join(directory,job.manifest.publicDir??'public',decodeURIComponent(key.slice(8))));
  }
  for (const snapshot of snapshots.values()) {
    if (snapshot.job.revision!==job.revision || JSON.stringify(snapshot.job.manifest)!==JSON.stringify(job.manifest))
      throw Error('加载时工程已变化，请重试');
    for (const input of snapshot.inputs) if(!input.includes('node_modules/')) paths.add(inputPath(input));
  }
  const version = createHash('sha256').update(script).update(first.script).update(css).update(icon).update(JSON.stringify(job));
  for (const [,data] of assets.values()) version.update(data);
  const stamp = ()=>[...paths].map(file=>{
    const stat = fs.statSync(file,{throwIfNoEntry:false});
    return [stat?.ino,stat?.mtimeMs,stat?.size].join('/');
  }).join('|');
  return {snapshots,registry,job,assets,css,icon,script,version:version.digest('hex'),stamp,initial:stamp()};
}

export async function startEditor({directory=root,port=0,executable,language,endpoint}={}) {
  let current=await compile(directory),pending,active,batch;
  // Optional local provenance follows the exact saved document across ports.
  const marksFile=()=>path.join(localFolder(directory,'conversation'),'manual.json');
  const signature=job=>hash(JSON.stringify([job.revision,job.manifest,job.values]));
  function manualEdits(job){
    try {
      if(!fs.existsSync(path.join(directory,'.vidbricks','conversation','manual.json')))return {};
      const record=readLocal(marksFile(),null);
      if(record?.signature===signature(job))return record.marks;
    } catch { /* An unavailable local cache must never prevent opening a project. */ }
    return {};
  }
  async function refresh() {
    if (pending) return pending;
    if (current.stamp()===current.initial) return current;
    pending=compile(directory).then(result=>current=result).finally(()=>{pending=undefined;});
    return pending;
  }
  async function handle(req,res) {
    const host='127.0.0.1:'+server.address().port;
    if (req.headers.host!==host || (req.headers.origin && req.headers.origin!=='http://'+host))
      return res.writeHead(403).end();
    const json = value=>respond(req,res,['application/json',JSON.stringify(value)]);
    if (req.method==='POST'&&req.url==='/import') {
      if (!req.headers.origin||req.headers['content-type']!=='application/octet-stream') return res.writeHead(403).end();
      const state=await refresh();
      if(req.headers['x-vidbricks-version']!==state.version)throw Error('工程已变化，请先重新载入');
      const file=await importMedia(directory,state.job.manifest,decodeURIComponent(req.headers['x-name']??''),req);
      return json(file);
    }
    if (req.method==='POST' && ['/ai','/batch','/save','/mix','/export','/cancel'].includes(req.url)) {
      if (!req.headers.origin || req.headers['content-type']!=='application/json') return res.writeHead(403).end();
      const chunks=[];
      let bytes=0;
      for await (const chunk of req) {
        bytes+=chunk.length;
        if (bytes>8_100_000) throw Error('工程数据过大');
        chunks.push(chunk);
      }
      const body=JSON.parse(Buffer.concat(chunks));
      const {version,revision,values,manifest,id,solo,frame,token}=body;
      if(req.url==='/batch') {
        const {BatchQueue}=await import('./batch.mjs');
        batch??=new BatchQueue(directory);
        if(body.action==='status')return json(batch.status());
        if(['pause','resume','cancel'].includes(body.action))return json(batch.command(body.action,token));
        if(!['start','retry'].includes(body.action))throw Error('未知队列操作');
        if(active)throw Error('请等待单次导出结束');
        const state=await refresh();
        if(state.version!==version||state.job.revision!==revision)throw Error('工程已变化，请重新读取');
        return json(body.action==='start'?batch.start(state,body):batch.command('retry',token,state,body.keys));
      }
      if (req.url==='/cancel') {
        if (!active || token!==active.token) return res.writeHead(409).end('当前任务已结束');
        active.controller.abort();
        return json({ok:true});
      }
      const state=await refresh();
      if (state.version!==version || state.job.revision!==revision)
        return res.writeHead(409).end('工程已由其他窗口修改，请重新载入');
      if (req.url==='/ai') {
        const {assistant}=await import('./assistant.mjs');
        const controller=new AbortController();
        res.once('close',()=>controller.abort());
        const result=await assistant({directory,executable,state,signal:controller.signal},body);
        if((await refresh()).version!==version)throw Error('工程已变化，请重新预览');
        return json(result);
      }
      if (req.url!=='/save') {
        let snapshot=state.snapshots.get(id);
        if (!snapshot) throw Error('找不到合成');
        const controller=new AbortController(),{signal}=controller;
        res.once('close',()=>controller.abort());
        if (req.url==='/mix') {
          const currentManifest=manifest??snapshot.job.manifest;
          const scene=currentManifest.compositions.find(s=>s.id===id);
          const job={...snapshot.job,manifest:currentManifest,values:validateRefinement(values),
            scene:{id,width:scene.width,height:scene.height,fps:scene.fps,duration:scene.duration??scene.timing.duration}};
          const assets=new Map(snapshot.assets);
          for (const n of job.manifest.compositions.find(s=>s.id===id).objects) {
            if(!n.audio&&n.component!=='Video')continue;
            for(const item of n.content?.asset?.options??[]) {
              const url='/assets/'+item.path.split('/').map(encodeURIComponent).join('/');
              if(!assets.has(url))assets.set(url,readMedia(directory,state.job.manifest,url));
            }
          }
          if (!Array.isArray(solo)||!solo.every(item=>typeof item==='string')) throw Error('独显参数无效');
          const pcm=await mixAudio({...snapshot,assets,job},{signal,solo});
          return respond(req,res,['audio/wav',wave(pcm,2)]);
        }
        snapshot=editionSnapshot(directory,snapshot,body.choice);
        if (active||batch?.busy) return res.writeHead(409).end('已有导出任务，请稍后重试');
        if (values!==undefined || solo!==undefined) throw Error('导出不接受草稿和独显');
        const file=id.replace(/[^a-zA-Z0-9_-]/g,'_')+'-'+Date.now()+(frame===undefined?'.mp4':'-f'+frame+'.png');
        const destination=path.resolve(directory,'exports',file);
        active={controller,token:randomUUID()};
        res.writeHead(200,{'content-type':'application/x-ndjson;charset=utf-8'});
        const send=event=>{if(!res.destroyed)res.write(JSON.stringify(event)+'\n');};
        try {
          send({stage:'prepare',token:active.token});
          await deliver({...snapshot,job:{...snapshot.job,mode:'export'}},destination,{frame,signal,
            onProgress:(stage,n,total)=>send({stage,n,total})});
          send({stage:'done',destination});
        } catch (err) {
          send(signal.aborted?{stage:'cancelled'}:{stage:'failed',error:err.message});
        } finally {active=undefined;res.end();}
        return;
      }
      const saved=saveProject(directory,state.registry,{revision,values,manifest,expected:state.job.manifest});
      const updated=await refresh();
      if(body.manual&&updated.job.revision===saved.revision){
        try {saveJson(marksFile(),{signature:signature(updated.job),marks:body.manual});}
        catch {return json({...saved,version:updated.version,manualCacheFailed:true});}
      }
      return json({...saved,version:updated.version});
    }
    if (req.method!=='GET') return res.writeHead(405).end();
    const state=await refresh();
    // Composition and layout options live in the editor URL, not in asset paths.
    switch (req.url.startsWith('/?')?'/':req.url) {
      case '/': return respond(req,res,['text/html',html]);
      case '/icon.svg': return respond(req,res,['image/svg+xml',state.icon]);
      case '/editor.js': return respond(req,res,['text/javascript',state.script]);
      case '/editor.css': return respond(req,res,['text/css',state.css]);
      case '/job': return json({...state.job,manual:manualEdits(state.job),version:state.version,language,endpoint,media:listMedia(directory,state.job.manifest)});
      case '/library': return json(listMedia(directory,state.job.manifest));
      case '/version': return json({version:state.version,revision:state.job.revision});
      default: {
        const data=state.assets.get(req.url)??readMedia(directory,state.job.manifest,req.url);
        if (!data) return res.writeHead(404).end();
        return respond(req,res,data);
      }
    }
  }
  const server=http.createServer((req,res)=>{
    res.setHeader('Cache-Control','no-store');
    res.setHeader('X-Frame-Options','DENY');
    res.setHeader('X-Content-Type-Options','nosniff');
    if(req.url.startsWith('/assets/')) res.setHeader('Content-Security-Policy',"default-src 'none'; style-src 'unsafe-inline'; sandbox");
    handle(req,res).catch(error=>{
      if (!res.headersSent) res.writeHead(422,{'content-type':'text/plain;charset=utf-8'});
      res.end(error.message);
    });
  });
  await new Promise((ok,fail)=>server.once('error',fail).listen(port,'127.0.0.1',ok));
  return {url:'http://127.0.0.1:'+server.address().port,async close(){server.close();server.closeAllConnections();await batch?.close();}};
}

if (process.argv[1]===fileURLToPath(import.meta.url)) {
  const {url}=await startEditor({directory:path.resolve(process.argv[2]??root),port:Number(process.env.PORT??0)});
  console.log('VidBricks  '+url);
}
