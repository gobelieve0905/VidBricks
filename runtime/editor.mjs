import {editorJobs} from './editor-jobs.mjs';
import {claimEditor,editorSession} from './editor-session.mjs';
import {lockSession} from '../src/agent-sessions.mjs';
import {once} from 'node:events';
import {aiRequestBytes,projectBytes,checkpointBytes} from '../src/project-size.mjs';
import {buildIdentity} from './build-identity.mjs';
import {openChats} from './open-chats.mjs';
import {generated} from './src/generated.mjs';
import {rememberArt,approvedRegistry,stagedArt,persistArt,retainArt} from './generated-art.mjs';
import {libraryCache} from './library-cache.mjs';
import {onlineLibrary} from './online-library.mjs';
import {recentResources,resourceStore} from './resource-store.mjs';
import fs from 'node:fs';
import {inCopy,readLocal,localFolder} from './trial.mjs';
import {saveJson,hash,sourceText} from '../src/files.mjs';
import http from 'node:http';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {createHash,randomBytes,randomUUID} from 'node:crypto';
import {bundle,root} from './build.mjs';
import {buildEditor,hasEditor,hotfixStore} from './hotfix.mjs';
import {nodeModules} from './node-hotfix.mjs';
import {projectArt} from './project-art.mjs';
import {prepare,editionSnapshot} from './host.mjs';
import {renderResources} from './render-cache.mjs';
import {mixChunks} from './audio.mjs';
import {exportRate} from './src/export-rate.mjs';
import {componentRange} from './src/component-export.mjs';
import {layerGraph} from '../src/layers.mjs';
import {deliver} from './delivery.mjs';
import {waveBlocks,rate} from '../scripts/render/pcm.mjs';
import {validateRefinement} from '../src/refine-store.mjs';
import {importMedia,listMedia,readMedia,videoVersion} from './media-library.mjs';
import {saveProject} from './src/project.mjs';
import {respond} from '../scripts/render/serve.mjs';
import {requestFileHttp,requestMemoryHttp,startFileHttpBridge} from '../src/file-http-bridge.mjs';
import {writeFileEditorPage} from '../src/file-http-browser.mjs';
import {cleanupStaleSession,removeSessionMarker,writeSessionMarker} from '../src/session-cleanup.mjs';
import {createSessionSupervisor} from '../src/session-supervisor.mjs';

// Pin the HTML, both stylesheets and JS to one validated build. The bootstrap
// is outside the patchable entry so even a broken module can be rolled back.
function html(n,ticket,language) {
  return `<!doctype html><html lang="${language==='en'?'en':'zh-CN'}" data-hotfix="${n}"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>VidBricks</title><link rel="icon" type="image/svg+xml" href="/icon.svg"><link rel="stylesheet" href="/editor.css?p=${n}">
<body><main id="workspace"></main><script type="module">
if(await (${claimEditor.toString()})()){
const report=state=>fetch('/hotfix/'+state,{method:'POST',headers:{'Content-Type':'application/json'},body:'${ticket}'});
const resume=${n} && sessionStorage.getItem('vidbricks.session');
const retryKey='vidbricks.boot.retry';
let timer,timedOut=false;
try {
  const load=import('/editor.js?p=${n}&boot=${ticket}');
  if (${n}) await Promise.race([load,new Promise((_,reject)=>{
    timer=setTimeout(()=>{timedOut=true;reject(Error('Editor initialization timed out'));},60000);
  })]);
  else await load;
  if (!window.vidbricks) throw Error('Editor initialization failed');
  sessionStorage.removeItem(retryKey);
  if (${n}) void report('ready').catch(()=>{});
} catch (err) {
  if (!${n}) throw err;
  if (resume) sessionStorage.setItem('vidbricks.session',resume);
  // Retry transient startup errors once in this tab before rejecting a patch.
  const retry=!timedOut && sessionStorage.getItem(retryKey)!=='${n}';
  if (retry) sessionStorage.setItem(retryKey,'${n}');
  const response=await report(retry?'retry':'failed');
  if (response.ok) location.reload();
  else throw err;
} finally {clearTimeout(timer);}
}
</script></body></html>`;
}
const files = ['vidbricks-project.json','vidbricks-refine.json'];

// Keep a last good build while a component or manifest is being written.
async function compile(directory) {

  const iconPath = path.resolve(root,'../assets/vidbricks-icon.svg');
  const icon = fs.readFileSync(iconPath);
  const css = fs.readFileSync(path.join(root,'src/editor/editor.css'),'utf8');
  const first=await prepare({directory});
  const {script,inputs} = await bundle('src/editor/index.mjs',generated(first.job.manifest)?{}:projectArt(directory,first.job.manifest));
  rememberArt(directory,first.job.manifest);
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

export async function startEditor({directory=root,port=0,executable,agent,language,endpoint,agentToken,agentAuthorize,agentRequest,hotfixes=hotfixStore(),transport:requestedTransport='auto'}={}) {
  const session=editorSession();
  const online=onlineLibrary(undefined,undefined,{store:libraryCache()});
  const resources=renderResources(),{decoder}=resources;
  let current=await compile(directory),pending,active,batch,operations=0;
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
  // Keep project version/revision independent of UI patches. Existing tabs
  // remain able to save and export while another tab upgrades.
  const builds=new Map(),boots=new Map(),excluded=new Set();
  const identity=buildIdentity();
  const selected=()=>hotfixes.current(excluded);
  function rejectPatch(n,reason){
    // A read-only cache must not leave the editor in a reload loop.
    excluded.add(n);
    hotfixes.fallback?.(n,reason);
    try {if(hotfixes.current()?.sequence===n)hotfixes.rollback(n,reason);}
    catch(err){console.warn('Could not persist editor fallback:',err.message);}
  }
  // Capture one module graph per operation. Only retry loading, never an
  // operation that may have written a file or contacted the model.
  async function business(){
    for(;;){
      const patch=selected();
      try {
        const modules=await nodeModules(patch);
        // A withdrawal may have arrived while loading the graph.
        if(selected()?.sequence===patch?.sequence)return modules;
      }
      catch(error){
        if(!patch)throw error;
        rejectPatch(patch.sequence,'node-init');
      }
    }
  }
  function page(n,version){
    const ticket=bootTicket(n,version);
    return html(n,ticket,language);
  }
  function bootTicket(n,version){
    if(!n)return '';
    const ticket=randomUUID();
    for(const [key,boot] of boots)if(boot.expires<Date.now())boots.delete(key);
    if(boots.size>=64)boots.delete(boots.keys().next().value);
    boots.set(ticket,{n,version,expires:Date.now()+120000,served:false});
    return ticket;
  }
  async function pageBuild(state) {
    const patch=selected();
    if(!hasEditor(patch))return 0;
    const n=patch.sequence;
    if(builds.get(n)?.version===state.version)return n;
    try {
      const {script}=await buildEditor(patch,generated(state.job.manifest)?{}:projectArt(directory,state.job.manifest));
      builds.set(n,{script,css:patch.files['editor.css']?.source??state.css,version:state.version});
      if(builds.size>3)builds.delete(builds.keys().next().value);
      return n;
    } catch(err) {
      console.warn('Editor hotfix p'+n+' failed:',err.message);
      if(state.stamp()!==state.initial||current!==state)throw err;
      rejectPatch(n,'editor-build');
      return pageBuild(state);
    }
  }
  async function refresh() {
    if (pending) return pending;
    if (current.stamp()===current.initial) return current;
    pending=compile(directory).then(result=>current=result).finally(()=>{pending=undefined;});
    return pending;
  }
  const jobs=editorJobs();
  let transport=['file-bearer','desktop'].includes(requestedTransport)?requestedTransport:'loopback-http',fileBridge,memoryToken;
  // Upload and decoder run independently. Either request may arrive first.
  const checks=new Map();
  function importCheck(id){
    if(!/^[a-f0-9-]{36}$/.test(id))throw Error('无法确认素材，请重新导入。');
    if(checks.has(id))return checks.get(id);
    if(checks.size>=128)throw Error('正在检查的文件过多，请稍后再试。');
    const {promise,resolve}=Promise.withResolvers();
    const timer=setTimeout(close,45000);
    function close(){
      clearTimeout(timer);
      resolve(false);
      if(checks.get(id)===check)checks.delete(id);
    }
    const check={close,approve:()=>resolve(true),promise};
    checks.set(id,check);
    return check;
  }
  async function handle(req,res) {
    const fileMode=transport==='file-bearer'||transport==='desktop';
    const host=fileMode?undefined:'127.0.0.1:'+server.address().port;
    // Sandboxed preview frames have opaque origins. Permit only browser font loads,
    // never cross-origin script reads, API calls or writes.
    const font=req.method==='GET'&&req.headers.origin==='null'&&req.headers['sec-fetch-dest']==='font'&&
      /^\/assets\/[^?]+\.woff2?$/i.test(req.url);
    if (!fileMode && (req.headers.host!==host || (!font&&req.headers.origin && req.headers.origin!=='http://'+host)))
      return res.writeHead(403).end();
    if(req.method==='GET'&&req.url==='/editor-session')return session.accept(req,res);
    if(req.method==='GET'&&req.url==='/editor-status')return respond(req,res,['text/plain',session.active()?'busy':'free']);
    if(req.method==='POST'&&!session.allows(req))return res.writeHead(409).end('编辑会话已失效，请返回当前编辑器');
    if(font)res.setHeader('Access-Control-Allow-Origin','null');
    const json = value=>respond(req,res,['application/json',JSON.stringify(value)]);
    const agentPrefix='/__vidbricks_agent__';
    if(req.method==='POST'&&req.url.startsWith(agentPrefix+'/')){
      if(!agentRequest||!agentToken)return res.writeHead(404).end();
      const token=req.headers.authorization?.replace(/^Bearer /,'');
      if(agentAuthorize?!agentAuthorize(token):token!==agentToken)return res.writeHead(401).end();
      const chunks=[];let bytes=0;
      for await(const chunk of req){bytes+=chunk.length;if(bytes>checkpointBytes)throw Error('请求过大');chunks.push(chunk);}
      const body=JSON.parse(Buffer.concat(chunks).toString('utf8'));
      return json(await agentRequest(req.url.slice(agentPrefix.length),body));
    }
    if(req.method==='POST'&&['/hotfix/ready','/hotfix/retry','/hotfix/failed'].includes(req.url)){
      if((!fileMode&&!req.headers.origin)||req.headers['content-type']!=='application/json')return res.writeHead(403).end();
      let ticket='';
      for await(const data of req){
        ticket+=data;
        if(ticket.length>36)return res.writeHead(400).end();
      }
      const boot=boots.get(ticket);
      boots.delete(ticket);
      if(!boot||boot.expires<Date.now())return res.writeHead(409).end();
      // A stale tab, interrupted download or a concurrent project write is
      // not evidence that the current installation is broken.
      if(req.url==='/hotfix/failed'&&selected()?.sequence===boot.n){
        if(boot.served&&boot.version===current.version&&!pending&&current.stamp()===current.initial)
          rejectPatch(boot.n,'editor-boot');
        else {
          excluded.add(boot.n);
          hotfixes.fallback?.(boot.n,'local-boot');
        }
      }
      return json({ok:true});
    }
    if(req.method==='POST'&&req.url==='/import/checked'){
      if(!fileMode&&!req.headers.origin)return res.writeHead(403).end();
      importCheck(req.headers['x-import-check']).approve();
      return json({ok:true});
    }
    if (req.method==='POST'&&req.url==='/import') {
      if ((!fileMode&&!req.headers.origin)||req.headers['content-type']!=='application/octet-stream') return res.writeHead(403).end();
      const state=await refresh();
      if(req.headers['x-vidbricks-version']!==state.version)throw Error('工程已变化，请先重新载入');
      const id=req.headers['x-import-check'];
      const check=id?importCheck(id):null;
      if(check){
        if(check.claimed)throw Error('请勿重复提交同一文件。');
        check.claimed=true;
        res.once('close',check.close);
      }
      try{
        const file=await importMedia(directory,state.job.manifest,decodeURIComponent(req.headers['x-name']??''),req,{
          reuse:req.headers['x-vidbricks-copy']!=='1',approval:check?.promise,canPublish:()=>session.allows(req)
        });
        return json(file);
      }finally{
        if(check){res.off('close',check.close);check.close();}
      }
    }
    if (req.method==='POST' && ['/online-library','/notes','/ai-job','/chats','/drawing','/control-audit','/resources','/ai','/batch','/save','/mix','/export','/cancel'].includes(req.url)) {
      if ((!fileMode&&!req.headers.origin) || req.headers['content-type']!=='application/json') return res.writeHead(403).end();
      const chunks=[];
      // A local recheck compares the sent draft, the live draft and the proposal.
      const limit=req.url==='/online-library'?14*1024*1024:req.url==='/resources'?92_000_000:
        req.url==='/ai'?aiRequestBytes:
        ['/save','/export','/mix','/drawing','/control-audit','/batch'].includes(req.url)?projectBytes*2+100_000:8_100_000;
      let bytes=0;
      for await (const chunk of req) {
        bytes+=chunk.length;
        if (bytes>limit) throw Error('工程数据过大');
        chunks.push(chunk);
      }
      const body=JSON.parse(Buffer.concat(chunks));
      if(!session.allows(req))return res.writeHead(409).end('编辑会话已失效');
      if(req.url==='/ai-job'){
        if(body.command==='pending'&&typeof body.viewer==='string'){
          return json({pending:jobs.pending(body.viewer,body.id,body.hold)});
        }
        if(body.command&&!['stop','release','answer'].includes(body.command))return res.writeHead(400).end();
        const control=new AbortController();
        res.once('close',()=>control.abort());
        const response=await jobs.poll(body,control.signal);
        if(res.destroyed)return;
        if(!session.allows(req))return res.writeHead(409).end('编辑会话已失效');
        if(!response)return res.writeHead(410).end('任务已结束或连接过期，请查看会话记录');
        return json(response);
      }
      if(req.url==='/chats'){
        const control=new AbortController();
        res.once('close',()=>control.abort());
        return json(await chats.request(body,control.signal));
      }
      const {version,revision,values,manifest,id,solo,frame,token}=body;
      if(req.url==='/batch') {
        const starting=['start','retry'].includes(body.action);
        if(!starting&&!['status','pause','resume','cancel'].includes(body.action))throw Error('未知队列操作');
        const state=starting?await refresh():undefined;
        // Keep an active worker (and its pause/cancel controls) pinned.
        if(!batch?.busy){
          const {BatchQueue}=(await business())['batch.mjs']??await import('./batch.mjs');
          if(!batch?.busy&&!(batch instanceof BatchQueue))batch=new BatchQueue(directory,undefined,resources);
        }
        if(body.action==='status')return json(batch.status());
        if(['pause','resume','cancel'].includes(body.action))return json(batch.command(body.action,token));
        if(active)throw Error('请等待单次导出结束');
        if(batch.busy)throw Error('当前批次仍在导出');
        if(state!==current||state.version!==version||state.job.revision!==revision)throw Error('工程已变化，请重新读取');
        return json(body.action==='start'?batch.start(state,body):batch.command('retry',token,state,body.keys));
      }
      if (req.url==='/cancel') {
        if (!active || token!==active.token) return res.writeHead(409).end('当前任务已结束');
        active.controller.abort();
        return json({ok:true});
      }
      const state=await refresh();
      if(!session.allows(req))return res.writeHead(409).end('编辑会话已失效');
      const stale=state.version!==version||state.job.revision!==revision;
      const recheck=req.url==='/ai'&&body.action==='verifyAgentDraft'&&body.allowRebase===true&&!body.live;
      if(stale&&recheck&&body.dirty===false&&!body.before){
        body.before=body.doc;
        body.doc={manifest:state.job.manifest,values:state.job.values};
        body.version=state.version;body.revision=state.job.revision;
      }else if(stale)return res.writeHead(409).end('工程文件已变化，请重新载入');
      if(req.url==='/notes')return json((await import('./notes.mjs')).notes(directory,body));
      if(req.url==='/control-audit'){
        approvedRegistry(directory,state,manifest);
        if(typeof body.target!=='string'||!body.target)throw Error('请选择验证图层');
        const abort=new AbortController();
        res.once('close',()=>abort.abort());
        const {auditControls}=await import('./control-audit.mjs');
        const input=sourceText(directory,'vidbricks-checks.json');
        const hints=input===null?[]:JSON.parse(input);
        if(!Array.isArray(hints))throw Error('无效的 vidbricks-checks.json');
        const results=await inCopy(directory,{manifest,values},async root=>
          auditControls(await prepare({directory:root,id}),{strict:false,target:body.target,frame,hints,signal:abort.signal}));
        return json(results);
      }
      if(req.url==='/drawing'){
        approvedRegistry(directory,state,manifest);
        if(body.readDrawing){
          const sources=stagedArt(directory,manifest);
          const {soundTickets}=await import('./staged-sound.mjs');
          return json({sources:sources?.size?[...sources]:undefined,sounds:soundTickets(directory,{manifest,values})});
        }
        let sounds;
        if(body.stageSounds){
          const {receiveSounds}=await import('./staged-sound.mjs');
          sounds=receiveSounds(directory,manifest,body.stageSounds);
          if(!body.stageDrawing)return json({staged:true,sounds});
        }
        if(body.stageDrawing){
          const {attachDrawings}=await import('./generated-art.mjs');
          const steps=Array.isArray(body.stageDrawing)?body.stageDrawing:[body.stageDrawing];
          let next={manifest},sources;
          for(const {components,files} of steps)
            ({next,sources}=attachDrawings(directory,next,{components},files,id,sources));
          if(!sources||next.manifest.art!==body.expectedArt)throw Error('绘制提案已变化，请重新检查');
          const {checkDrawings}=await import('../src/check-drawings.mjs');
          await inCopy(directory,{...next,values:values??state.job.values},checkDrawings,[],sources);
          rememberArt(directory,next.manifest,sources);
          return json({staged:true,sounds});
        }
        if(!generated(manifest)&&!body.resourcePreview)throw Error('无效的绘制入口');
        const art=projectArt(directory,manifest,stagedArt(directory,manifest));
        const {script}=await bundle('src/isolated-stage.mjs',art);
        return json({script});
      }
      if(req.url==='/online-library')return json(await online(body));
      if(req.url==='/resources')return json(await resourceStore(directory,state,body));
      if (req.url==='/ai') {
        const controller=new AbortController();
        res.once('close',()=>controller.abort());
        const {assistant}=(await business())['assistant.mjs']??await import('./assistant.mjs');
        const {liveHistory}=chats;
        if((res.destroyed||controller.signal.aborted)&&!(body.live===true&&body.detached===true))return;
        if(state!==current)throw Error('工程已变化，请重新预览');
        if(body.live===true&&body.detached===true){
          return json(jobs.launch(body,async(signal,report,interactions)=>{
            const finish=chats.track(body);
            try{
              const result=await assistant({directory,executable,agent,state,signal,liveHistory,
                report:event=>{finish.update?.(event);report(event);},...interactions},body);
              if((await refresh()).version!==version)
                throw Error('工程已变化，请重新预览');
              return result;
            }finally{finish();}
          }));
        }
        const stream=body.live===true;
        const report=event=>{
          if(!stream||res.destroyed)return;
          if(!res.headersSent)res.writeHead(200,{'Content-Type':'application/x-ndjson; charset=utf-8'});
          res.write(JSON.stringify(event)+'\n');
        };
        const finish=chats.track(body);
        const publish=event=>{finish.update?.(event);report(event);};
        try {
          const assertCurrent=async()=>{
            if((await refresh()).version!==body.version)throw Error('工程已变化，请重新预览');
          };
          const result=await assistant({directory,executable,agent,state,signal:controller.signal,liveHistory,report:publish,assertCurrent},body);
          await assertCurrent();
          if(stale&&recheck&&result.refreshed)result.savedBase={doc:body.doc,version:body.version,revision:body.revision,manual:manualEdits(state.job)};
          if(!stream)return json(result);
          report({result});
        } catch(error) {
          if(!stream)throw error;
          report({error:error.message});
        }finally{finish();}
        return res.end();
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
          // A draft can replace an image with video before saving. Include
          // its source audio without loading unrelated still image options.
          for (const n of scene.objects) {
            for(const item of n.content?.asset?.options??[]) {
              if(!n.audio&&n.component!=='Video'&&item.kind!=='video')continue;
              const url='/assets/'+item.path.split('/').map(encodeURIComponent).join('/');
              if(!assets.has(url))assets.set(url,readMedia(directory,state.job.manifest,url));
            }
          }
          if (!Array.isArray(solo)||!solo.every(item=>typeof item==='string')) throw Error('独显参数无效');
          const registry=approvedRegistry(directory,state,currentManifest);
          const blocks=mixChunks({...snapshot,assets,job,registry},{signal,solo,decoder});
          const length=Math.round(rate*job.scene.duration/job.scene.fps)*2;
          try{
            for await(const chunk of waveBlocks(blocks,length,2)){
              if(!res.headersSent)res.writeHead(200,{'content-type':'audio/wav','content-length':44+length*2});
              if(!res.write(chunk))await once(res,'drain',{signal});
            }
            return res.end();
          }catch(error){
            if(res.headersSent)return res.destroy();
            throw error;
          }
        }
        const component=body.componentExport;
        const fps=frame===undefined?exportRate(body.fps):undefined;
        const preview=body.previewDoc;
        if(preview!==undefined){
          if(component!==undefined||!preview?.manifest||!preview.values)throw Error('预览版本无效');
          approvedRegistry(directory,state,preview.manifest);
        }else if(component===undefined)snapshot=editionSnapshot(directory,snapshot,body.choice);
        if (active||batch?.busy) return res.writeHead(409).end('已有导出任务，请稍后重试');
        if (values!==undefined || solo!==undefined) throw Error('导出不接受草稿和独显');
        const file=id.replace(/[^a-zA-Z0-9_-]/g,'_')+(preview?'-preview-':component===undefined?'-':'-component-')+Date.now()+(frame===undefined?'.mp4':'-f'+frame+'.png');
        const destination=path.resolve(directory,'exports',file);
        active={controller,token:randomUUID()};
        res.writeHead(200,{'content-type':'application/x-ndjson;charset=utf-8'});
        const send=event=>{if(!res.destroyed)res.write(JSON.stringify(event)+'\n');};
        try {
          send({stage:'prepare',token:active.token});
          if(preview)snapshot=await inCopy(directory,preview,root=>prepare({directory:root,id,mode:'export'}));
          if(component!==undefined){
            const {doc,ids}=component;
            approvedRegistry(directory,state,doc.manifest);
            snapshot=await inCopy(directory,doc,root=>prepare({directory:root,id,mode:'export'}));
            const {job}=snapshot;
            const scene=job.manifest.compositions.find(s=>s.id===id);
            const {from,to}=componentRange(layerGraph(scene,job.values),ids);
            if(frame!==undefined&&!(frame>=from&&frame<to))throw Error('所选帧不在组件区间内');
            job.componentExport={ids,offset:frame===undefined?from:0,transparent:frame!==undefined};
            if(frame===undefined)job.scene.duration=to-from;
          }
          await deliver({...snapshot,job:{...snapshot.job,mode:'export'}},destination,{frame,fps,signal,decoder,resources,
            onProgress:(stage,n,total)=>send({stage,n,total})});
          send({stage:'done',destination});
        } catch (err) {
          send(signal.aborted?{stage:'cancelled'}:{stage:'failed',error:err.message});
        } finally {active=undefined;res.end();}
        return;
      }
      const {persistAssets}=await import('./version-restore.mjs');
      if(!session.allows(req))return res.writeHead(409).end('编辑会话已失效');
      const saved=persistAssets(directory,manifest,values,()=>persistArt(directory,state,manifest,registry=>
        saveProject(directory,registry,{revision,values,manifest,expected:state.job.manifest})));
      const updated=await refresh();
      try{
        if(updated.job.revision!==saved.revision)throw Error('工程已变化');
        const {captureVersion}=await import('./version-files.mjs');
        const {manifest,values}=updated.job;
        const point=await captureVersion(directory,{manifest,values},{
          view:body.choice?{id,choice:body.choice}:undefined,source:body.restoredFrom?'restore':'save',
          restoredFrom:body.restoredFrom,name:body.restoredFrom?'恢复后保存':'保存',manual:body.manual});
        saved.historyId=point.id;
        if(point.status!=='complete')saved.historyIncomplete=true;
      }catch(error){saved.historyError=error.message;}
      if(body.manual&&updated.job.revision===saved.revision){
        try {saveJson(marksFile(),{signature:signature(updated.job),marks:body.manual});}
        catch {return json({...saved,version:updated.version,manualCacheFailed:true});}
      }
      return json({...saved,version:updated.version});
    }
    if (req.method!=='GET') return res.writeHead(405).end();
    const resource=/^\/editor\.(js|css)\?p=(\d+)(?:&boot=([a-f0-9-]*))?$/.exec(req.url);
    if(resource){
      const n=Number(resource[2]),build=n?builds.get(n):current;
      if(!build||n&&selected()?.sequence!==n)return res.writeHead(409).end();
      if(n&&resource[1]==='js'){
        const boot=boots.get(resource[3]);
        if(!boot||boot.expires<Date.now()||boot.n!==n||boot.version!==build.version)
          return res.writeHead(409).end();
        res.once('finish',()=>{boot.served=true;});
      }
      return respond(req,res,resource[1]==='js'?['text/javascript',build.script]:['text/css',build.css]);
    }
    const state=await refresh();
    if(req.url.startsWith('/video-version/assets/')){
      const controller=new AbortController();
      res.once('close',()=>controller.abort());
      const digest=await videoVersion(directory,state.job.manifest,state.assets,req.url.slice('/video-version'.length),controller.signal);
      if(!digest)return res.writeHead(404).end();
      return json({digest});
    }
    // Composition and layout options live in the editor URL, not in asset paths.
    switch (req.url.startsWith('/?')?'/':req.url) {
      case '/':
        res.setHeader('Content-Security-Policy',"frame-src 'self'");
        return respond(req,res,['text/html',page(await pageBuild(state),state.version)]);
      case '/icon.svg': return respond(req,res,['image/svg+xml',state.icon]);
      case '/editor.js': return respond(req,res,['text/javascript',state.script]);
      case '/editor.css': return respond(req,res,['text/css',state.css]);
      case '/job': return json({...state.job,editorEpoch:session.epoch(),identity:{...identity,sequence:selected()?.sequence??0},manual:manualEdits(state.job),version:state.version,language,endpoint:transport==='loopback-http'?endpoint:agentRequest?'/__vidbricks_agent__':endpoint,recent:recentResources(directory),media:listMedia(directory,state.job.manifest)});
      case '/library': return json(listMedia(directory,state.job.manifest));
      case '/version': {
        const patch=selected();
        // A Node-only change needs no browser reload. Dropping a previously
        // active UI overlay still switches the page back to the built-in UI.
        return json({version:state.version,revision:state.job.revision,
          hotfix:hasEditor(patch)?patch.sequence:0,working:Boolean(active||batch?.busy||operations||jobs.busy)});
      }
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
    const operation=req.method==='POST'&&req.url!=='/ai-job';
    if(operation)operations++;
    handle(req,res).finally(()=>{if(operation)operations--;}).catch(error=>{
      if (!res.headersSent) res.writeHead(422,{'content-type':'text/plain;charset=utf-8'});
      res.end(error.message);
    });
  });
  const stat=fs.statSync(directory,{bigint:true});
  const identityKey=stat.ino?stat.dev+'/'+stat.ino:fs.realpathSync(directory);
  const release=lockSession('editor:'+identityKey,'此工程已打开，请回到原编辑器',localFolder(directory,'editors'));
  const editorSessionDir=localFolder(directory,'editor');
  const staleMarker=path.join(editorSessionDir,'.session.json');
  if(fs.existsSync(staleMarker))cleanupStaleSession(editorSessionDir);
  else if(fs.existsSync(editorSessionDir))fs.rmSync(editorSessionDir,{recursive:true,force:true});
  writeSessionMarker(editorSessionDir,{kind:'editor',project:directory});
  if(transport==='loopback-http'){
    try{await new Promise((ok,fail)=>server.once('error',fail).listen(port,'127.0.0.1',ok));}
    catch(err){
      if(!['EPERM','EACCES','EADDRNOTAVAIL'].includes(err?.code)){
        try { server.close();server.closeAllConnections(); } catch {}
        try { fs.rmSync(editorSessionDir,{recursive:true,force:true}); } catch {}
        release();
        throw err;
      }
      transport='file-bearer';
    }
  }
  if(transport==='file-bearer'||transport==='desktop'){
    try{
      const bridgeDirectory=transport==='desktop'?editorSessionDir:path.join(editorSessionDir,'http-bridge');
      if(transport==='desktop')memoryToken=randomBytes(32).toString('hex');
      else fileBridge=startFileHttpBridge({directory:bridgeDirectory,handle});
      const n=await pageBuild(current),build=n?builds.get(n):{script:current.script,css:current.css};
      const ticket=bootTicket(n,current.version);
      const pageDirectory=fileBridge?.directory??bridgeDirectory;
      const page=writeFileEditorPage({directory:pageDirectory,token:fileBridge?.token??memoryToken,
        language,ticket,sequence:n,script:build?.script??current.script,css:build?.css??current.css,icon:current.icon,
        claimEditor:claimEditor.toString()});
      if(fileBridge)fileBridge.browserPage=page;
      else fileBridge={directory:bridgeDirectory,token:memoryToken,browserPage:page,
        close(){fs.rmSync(path.join(bridgeDirectory,'browser'),{recursive:true,force:true});}};
    } catch(error){
      fileBridge?.close();
      removeSessionMarker(editorSessionDir);
      try { fs.rmSync(editorSessionDir,{recursive:true,force:true}); } catch {}
      release();
      throw Error('编辑器文件通道无法启动。请检查工程目录权限。',{cause:error});
    }
  }
  let chats,releaseArt;
  try{
    chats=openChats(directory,transport==='loopback-http'?server.address().port:0);
    releaseArt=retainArt(directory);
  } catch(err){
    chats?.close();
    fileBridge?.close();
    try { server.close();server.closeAllConnections(); } catch {}
    try { fs.rmSync(editorSessionDir,{recursive:true,force:true}); } catch {}
    release();
    throw err;
  }
  const browserUrl=fileBridge?.browserPage?pathToFileURL(fileBridge.browserPage).href:undefined;
  const info={transport,url:transport==='loopback-http'?'http://127.0.0.1:'+server.address().port:undefined,
    endpoint:transport==='loopback-http'?endpoint:agentRequest?'/__vidbricks_agent__':endpoint,agentToken,
    directory:fileBridge?.directory,token:fileBridge?.token,browserPage:fileBridge?.browserPage,
    browserUrl:browserUrl&&agentToken?browserUrl+'#vidbricks='+agentToken:browserUrl};
  const supervisor=createSessionSupervisor();
  supervisor.add(()=>release());
  supervisor.add(()=>{removeSessionMarker(editorSessionDir);});
  supervisor.add(()=>batch?.close());
  supervisor.add(()=>session.release());
  supervisor.add(()=>{if(server.listening)server.close();server.closeAllConnections();});
  supervisor.add(()=>releaseArt());
  supervisor.add(()=>chats.close());
  supervisor.add(()=>fileBridge?.close());
  supervisor.add(()=>jobs.close());
  supervisor.add(()=>{for(const check of checks.values())check.close();});
  return {...info,request:transport==='file-bearer'?options=>requestFileHttp(info,options):transport==='desktop'?options=>requestMemoryHttp(handle,options):undefined,
    close(){return supervisor.close();}};
}

if (process.argv[1]===fileURLToPath(import.meta.url)) {
  const {url}=await startEditor({directory:path.resolve(process.argv[2]??root),port:Number(process.env.PORT??0)});
  console.log('VidBricks  '+url);
}
