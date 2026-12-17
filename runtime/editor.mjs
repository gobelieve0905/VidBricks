import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {bundle,root} from './build.mjs';
import {prepare} from './host.mjs';
import {saveProject} from './src/project.mjs';
import {respond} from '../scripts/render/serve.mjs';

const html = `<!doctype html><html lang="zh-CN"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>VidBricks</title><link rel="icon" type="image/svg+xml" href="/icon.svg"><link rel="stylesheet" href="/editor.css">
<body><main id="workspace"></main><script type="module" src="/editor.js"></script></body></html>`;
const files = ['remotion-agent-project.json','remotion-agent-refine.json'];

// Keep a last good build while a component or manifest is being written.
async function compile(directory) {
  const {script,inputs} = await bundle('src/editor/index.mjs');
  const iconPath = path.resolve(root,'../assets/remotion-studio-agent-icon.svg');
  const icon = fs.readFileSync(iconPath);
  const css = fs.readFileSync(path.join(root,'src/editor/editor.css'),'utf8');
  const {job,assets,registry} = await prepare({directory});
  const paths = new Set([...inputs.filter(f=>!f.includes('node_modules/')).map(f=>path.resolve(root,f)),
    iconPath,path.join(root,'src/editor/editor.css'),...files.map(f=>path.join(directory,f))]);
  for (const scene of job.manifest.compositions) {
    if (scene.id!==job.scene.id) {
      const extra = await prepare({directory,id:scene.id});
      for (const [key,entry] of extra.assets) assets.set(key,entry);
    }
  }
  for (const key of assets.keys()) {
    paths.add(path.join(directory,job.manifest.publicDir??'public',decodeURIComponent(key.slice(8))));
  }
  const version = createHash('sha256').update(script).update(css).update(icon).update(JSON.stringify(job));
  for (const [,data] of assets.values()) version.update(data);
  const stamp = ()=>[...paths].map(file=>{
    const stat = fs.statSync(file,{throwIfNoEntry:false});
    return [stat?.ino,stat?.mtimeMs,stat?.size].join('/');
  }).join('|');
  return {registry,job,assets,css,icon,script,version:version.digest('hex'),stamp,initial:stamp()};
}

export async function startEditor({directory=root,port=0}={}) {
  let current=await compile(directory),pending;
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
    if (req.method==='POST' && req.url==='/save') {
      if (!req.headers.origin || req.headers['content-type']!=='application/json') return res.writeHead(403).end();
      const chunks=[];
      let bytes=0;
      for await (const chunk of req) {
        bytes+=chunk.length;
        if (bytes>4_010_000) throw Error('精修文件超过 4 MB');
        chunks.push(chunk);
      }
      const {version,revision,values}=JSON.parse(Buffer.concat(chunks));
      const state=await refresh();
      if (state.version!==version || state.job.revision!==revision)
        return res.writeHead(409).end('工程已由其他窗口修改，请重新载入');
      const saved=saveProject(directory,state.registry,{revision,values});
      const updated=await refresh();
      return json({...saved,version:updated.version});
    }
    if (req.method!=='GET') return res.writeHead(405).end();
    const state=await refresh();
    switch (req.url) {
      case '/': return respond(req,res,['text/html',html]);
      case '/icon.svg': return respond(req,res,['image/svg+xml',state.icon]);
      case '/editor.js': return respond(req,res,['text/javascript',state.script]);
      case '/editor.css': return respond(req,res,['text/css',state.css]);
      case '/job': return json({...state.job,version:state.version});
      case '/version': return json({version:state.version,revision:state.job.revision});
      default: {
        const data=state.assets.get(req.url);
        if (!data) return res.writeHead(404).end();
        return respond(req,res,data);
      }
    }
  }
  const server=http.createServer((req,res)=>{
    res.setHeader('Cache-Control','no-store');
    res.setHeader('X-Frame-Options','DENY');
    handle(req,res).catch(error=>{
      if (!res.headersSent) res.writeHead(422,{'content-type':'text/plain;charset=utf-8'});
      res.end(error.message);
    });
  });
  await new Promise((ok,fail)=>server.once('error',fail).listen(port,'127.0.0.1',ok));
  return {url:'http://127.0.0.1:'+server.address().port,close(){server.close();server.closeAllConnections();}};
}

if (process.argv[1]===fileURLToPath(import.meta.url)) {
  const {url}=await startEditor({directory:path.resolve(process.argv[2]??root),port:Number(process.env.PORT??0)});
  console.log('VidBricks  '+url);
}
