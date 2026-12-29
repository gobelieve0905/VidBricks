import {copyLegacyFixture} from '../runtime/test/legacy-fixture.mjs';
import {engineFolder} from '../src/legacy-identity.mjs';
// Run against an extracted release, never the developer's project or account.
import {spawn,execFileSync} from 'node:child_process';
import {createInterface} from 'node:readline';
import {once} from 'node:events';
import {fileURLToPath} from 'node:url';
import fs from 'node:fs';
import net from 'node:net';
import {createHash} from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
const win=process.platform==='win32';
const r=path.resolve(process.argv[2],win?'.':'Contents/Resources');
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'studio-library-'));
const out=process.env.VIDBRICKS_REPORT?path.resolve(process.env.VIDBRICKS_REPORT):path.join(temp,'reports');
const audit=path.join(out,'loads');
fs.mkdirSync(audit,{recursive:true});
const stats={platform:process.platform,arch:process.arch,sessions:[],version:process.version};
const root=path.join(temp,'测试 工程');
// Keep the preferred port occupied across new, open and migration on both platforms.
const server=net.createServer(socket=>socket.destroy()).listen(0,'127.0.0.1');
server.unref();
await once(server,'listening');
const env={HOME:temp,USERPROFILE:temp,TEMP:temp,TMP:temp,TMPDIR:temp,
  PATH:win?path.join(process.env.SystemRoot,'System32'):'/usr/bin:/bin',
  VIDBRICKS_TOOL_CACHE:path.join(temp,'离线 渲染'),PLAYWRIGHT_BROWSERS_PATH:path.join(temp,'no-browsers'),
  NODE_OPTIONS:'--import='+new URL('../scripts/desktop/offline.mjs',import.meta.url).href,VIDBRICKS_AUDIT:audit,
  VIDBRICKS_SYSTEM_PI:'off',npm_config_cache:path.join(temp,'empty-cache'),
  VIDBRICKS_HOME:path.join(temp,'state'),VIDBRICKS_PORT:String(server.address().port),
  VIDBRICKS_WORKSPACE_TRANSPORT:'loopback',npm_config_offline:'true'};
if(win){
  for(const key of ['SystemRoot','WINDIR','ComSpec','PATHEXT','ProgramFiles','ProgramFiles(x86)','ProgramData','PROCESSOR_ARCHITECTURE'])if(process.env[key])env[key]=process.env[key];
  env.UV_THREADPOOL_SIZE='12';
  env.APPDATA=path.join(temp,'Roaming');env.LOCALAPPDATA=path.join(temp,'Local');
  for(const p of [env.APPDATA,env.LOCALAPPDATA])fs.mkdirSync(p);
}
let servicePort;
const node=path.join(r,win?'runtime/node.exe':'runtime/node');
const agent=path.join(r,'agent/bin.mjs');
const inspect=folder=>JSON.parse(execFileSync(node,['workspace.mjs','inspect',folder],{cwd:r,env,encoding:'utf8',timeout:15000}));
const original=path.join(temp,'历史 原件'),copy=path.join(temp,'迁移 副本');
async function open(mode,folder=root,source='',seed=false){
  const start=performance.now();
  let prepared=false;
  const language=mode==='open'?'en':'zh';
  const child=spawn(node,['workspace.mjs',mode,folder,source],{cwd:r,env:{...env,VIDBRICKS_LANGUAGE:language},stdio:['pipe','pipe','inherit']});
  const closed=once(child,'exit');
  const timer=setTimeout(()=>child.kill(),150000);
  let ready=false;
  let fileMode=false;
  try{
    for await(const line of createInterface({input:child.stdout})){
      const msg=JSON.parse(line);
      if(msg.error)throw Error(msg.error);
      if(msg.fileTransport){
        fileMode=true;
        child.stdin.write(JSON.stringify({id:'smoke',method:'GET',url:'/version',headers:{}})+'\n');
        continue;
      }
      if(fileMode&&msg.fileResponse){
        assert.equal(msg.fileResponse.id,'smoke');
        assert.equal(msg.fileResponse.status,200);
        assert.match(Buffer.from(msg.fileResponse.body??'','base64').toString('utf8'),/"version"/);
        ready=true;
        break;
      }
      if(msg.progress){
        if(msg.percent!=null){
          assert.ok(Number.isInteger(msg.percent)&&msg.percent>=0&&msg.percent<=100);
          if(msg.percent===100)prepared=true;
        }
        console.log(mode,Math.round(performance.now()-start)+'ms',msg.progress,msg.percent??'');
      }
      if(!msg.ready)continue;
      if(win)assert.equal(prepared,mode!=='open','Windows should prepare the bundled CLI only for new copies');
      console.log(mode,'ready',Math.round(performance.now()-start)+'ms');
      const u=new URL(msg.ready);
      assert.equal(u.hostname,'127.0.0.1');
      assert.equal(u.searchParams.get('composition'),'LayeredScene');
      const response=await fetch(u,{signal:AbortSignal.timeout(45000)});
      assert.equal(response.status,200);
      assert.match(await response.text(),/id="workspace"/);
      const job=await (await fetch(u.origin+'/job')).json();
      const service=JSON.parse(fs.readFileSync(path.join(env.VIDBRICKS_HOME,'daemon.json'),'utf8'));
      assert.notEqual(service.port,server.address().port);
      servicePort??=service.port;
      assert.ok(job.endpoint==='/__vidbricks_agent__'||job.endpoint==='http://127.0.0.1:'+servicePort);
      assert.equal(job.language,language);assert.equal(job.manifest.runtimeVersion,1);
      const launch={mode,folder:path.basename(folder),language,ms:Math.round(performance.now()-start),layers:job.manifest.compositions[0].objects.length};
      const token=new URLSearchParams(u.hash.slice(1)).get('vidbricks');
      const endpoint=job.endpoint.startsWith('/')?u.origin+job.endpoint:job.endpoint;
      async function post(route,body={}){
        const res=await fetch(endpoint+'/refine/'+route,{
          method:'POST',body:JSON.stringify(body),signal:AbortSignal.timeout(15000),
          headers:{'content-type':'application/json',origin:u.origin,authorization:'Bearer '+token}});
        const data=await res.json();
        assert.equal(res.status,200,data.error);
        return data;
      }
      const {catalog,revision,values}=await post('read');
      assert.equal(catalog[0].layerVersion,1);
      if(mode==='new'){
        assert.equal(catalog[0].objects.length,0);
        assert.equal(launch.layers,0);
        stats.sessions.push(launch);
        ready=true;
        break;
      }
      assert.equal(catalog[0].objects.length,10);
      if(seed){
        values.positions['scene:title']=[37,9];
        assert.notEqual((await post('save',{revision,values})).revision,revision);
      }else if(folder===root) assert.deepEqual(values.positions['scene:title'],[37,9]);
      if(mode==='open'&&folder===root&&!seed) {
        const {version,scene}=job;
        const event=async body=>{
          const reply=await fetch(u.origin+'/export',{method:'POST',headers:{origin:u.origin,'content-type':'application/json'},
            body:JSON.stringify({version,revision:job.revision,id:scene.id,...body}),signal:AbortSignal.timeout(180000)});
          const lines=await reply.text();
          assert(reply.ok,lines);
          const messages=lines.trim().split('\n').map(s=>JSON.parse(s));
          assert.equal(messages.at(-1).stage,'done',lines.slice(-500));
          return messages.at(-1).destination;
        };
        fs.copyFileSync(await event({frame:26}),path.join(out,'desktop.png'));
        fs.copyFileSync(await event({}),path.join(out,'desktop.mp4'));
      }
      stats.sessions.push(launch);
      ready=true;
      break;
    }
  }finally{child.stdin.end();await closed;clearTimeout(timer);}
  const [code,signal]=await closed;
  assert.ok(ready,`${mode} exited before ready: code=${code}, signal=${signal}`);
  assert.equal(code,0,`${mode} shutdown: code=${code}, signal=${signal}`);
  console.log(mode,'VidBricks + edit persistence OK');
}
try{
  const setup=(archive=[])=>JSON.parse(execFileSync(node,[agent,'prepare',...archive],{cwd:r,env,encoding:'utf8',timeout:300000}));
  const zip=process.argv[3]||process.env.VIDBRICKS_RENDER_ZIP;
  const encoderZip=win&&(process.argv[4]||process.env.VIDBRICKS_ENCODER_ZIP);
  if(!zip&&!encoderZip)delete env.NODE_OPTIONS;
  const prepared=execFileSync(node,['workspace.mjs','renderer',zip?path.resolve(zip):'',encoderZip?path.resolve(encoderZip):''],{cwd:r,env,encoding:'utf8',timeout:660000})
    .trim().split('\n').map(line=>JSON.parse(line));
  const first=prepared.at(-1);
  const steps=prepared.slice(0,-1).map(item=>item.percent);
  assert.equal(steps.at(-1),100);
  assert(steps.every((n,i)=>Number.isInteger(n)&&n>=0&&n<=100&&(i===0||n>steps[i-1])));
  env.NODE_OPTIONS='--import='+new URL('../scripts/desktop/offline.mjs',import.meta.url).href;
  assert.equal(first.cached,false);
  const cached=setup();
  assert.equal(cached.cached,true);
  if(win) {
    assert.equal(first.encoder.cached,false);
    assert.equal(cached.encoder.cached,true);
    stats.encoder={version:first.encoder.version,source:first.encoder.url,checksum:first.encoder.sha256,cached:true};
  }
  stats.renderer={version:first.version,source:first.url,checksum:first.sha256,cached:true};
  await open('new');
  assert.equal(inspect(root).install,false);
  // New projects start empty. Load the layered test fixture only into our
  // disposable copy, then exercise edit persistence and rendering on reopen.
  for(const name of ['src','public','vidbricks-project.json','vidbricks-refine.json'])
    fs.cpSync(new URL('../starter/'+name,import.meta.url),path.join(root,name),{recursive:true});
  await open('open',root,'',true);
  if(win){
    console.log('Checking portable launcher');
    const result=execFileSync(env.ComSpec,['/d','/s','/c','""'+path.join(r,'VidBricks.cmd')+'" -InspectProject "'+root+'""'],
      {cwd:path.dirname(temp),env,windowsVerbatimArguments:true,encoding:'utf8',stdio:['ignore','pipe','inherit'],timeout:45000});
    assert.equal(JSON.parse(result.trim().replace(/^\uFEFF/, '')).composition,'LayeredScene');
    stats.windowsLaunchers=['VidBricks.cmd','studio-agent.cmd'];
  }
  const options={cwd:root,env,stdio:'inherit',timeout:60000};
  const launcher=path.join(r,win?'studio-agent.cmd':'studio-agent');
  const fresh=path.join(temp,'本地 CLI 样板');
  const launch=(...args)=>win?
    execFileSync(env.ComSpec,['/d','/s','/c','""'+launcher+'" '+args.map(a=>'"'+a+'"').join(' ')+'"'],
      {...options,windowsVerbatimArguments:true}):
    execFileSync(launcher,args,options);
  launch('check','--layers');
  launch('init',fresh);
  assert.equal(inspect(fresh).migrate,false);
  assert.equal(fs.readdirSync(path.join(fresh,'vendor')).filter(name=>name.endsWith('.tgz')).length,1);
  execFileSync(node,[path.join(r,'npm/bin/npm-cli.js'),'--offline','--no-update-notifier','run','check'],
    {...options,env:{...env,PATH:path.dirname(node)+path.delimiter+env.PATH}});
  stats.localPack=true;
  console.log('Portable launcher, local pack and project CLI scripts OK');
  await open('open');
  const other=path.join(temp,'无工程清单');
  fs.mkdirSync(other);
  fs.writeFileSync(path.join(other,'package.json'),JSON.stringify({scripts:{preinstall:'exit 1'}}));
  assert.throws(()=>inspect(other));
  copyLegacyFixture(original);
  const fingerprint=folder=>fs.globSync('**/*',{cwd:folder}).sort().filter(f=>fs.statSync(path.join(folder,f)).isFile())
    .map(f=>[f,createHash('sha256').update(fs.readFileSync(path.join(folder,f))).digest('hex')]);
  const before=fingerprint(original);
  assert.equal(inspect(original).migrate,true);
  await open('migrate',copy,original);
  assert.deepEqual(fingerprint(original),before);
  assert.equal(inspect(copy).migrate,false);
  assert.equal(JSON.parse(fs.readFileSync(path.join(copy,'migration-report.json'))).originalUnchanged,true);
  await open('open',copy);
  stats.originalFiles=before.length;
  const cli=(folder,...args)=>execFileSync(node,[agent,...args],{env,cwd:folder,stdio:'inherit',timeout:300000});
  cli(root,'check','--layers');
  cli(root,'preview','preview.png','--composition','LayeredScene','--frame=26');
  cli(root,'render','sample.mp4','--composition','LayeredScene');
  for(const [name,desk] of [['preview.png','desktop.png'],['sample.mp4','desktop.mp4']]){
    const file=path.join(root,name),data=fs.readFileSync(file);
    if(name.endsWith('.png')) {
      assert.equal(data.toString('hex',0,8),'89504e470d0a1a0a');
      assert(data.equals(fs.readFileSync(path.join(out,desk))));
    } else assert.equal(data.toString('ascii',4,8),'ftyp');
    fs.copyFileSync(file,path.join(out,name));
  }
  cli(copy,'preview','reopened.png','--frame=18');
  fs.copyFileSync(path.join(copy,'reopened.png'),path.join(out,'migrated.png'));
  const local=path.join(root,'node_modules','vidbricks','bin.mjs');
  execFileSync(node,[local,'check','--layers'],{env,cwd:root,timeout:60000});
  stats.localCLI=true;
  for(const file of ['.pi','.agents','.claude','.codex','state/plugins','state/client-plugins','测试 工程/node_modules/@earendil-works/pi-coding-agent'])assert.ok(!fs.existsSync(path.join(temp,file)),file);
  console.log('PASS independent editing, PNG and MP4 without AI');
  const client = action => JSON.parse(execFileSync(node,['workspace.mjs','clients',action],{cwd:r,env,encoding:'utf8'}));
  assert.match(client('marketplace').clipboard,/github\.com\/gobelieve0905\/VidBricks/);
  assert.match(client('mcp').clipboard,/^\[mcp_servers\.studio\]/);
  const {directory} = client('codex');
  const files = execFileSync(win?'tar.exe':'/usr/bin/unzip',win?['-tf',path.basename(directory)]:['-Z1',directory],{cwd:path.dirname(directory),encoding:'utf8'}).trim().split(/\r?\n/);
  for(const name of ['.agents/plugins/marketplace.json','.codex-plugin/plugin.json','.mcp.json','start.mjs','skills/studio-editor/SKILL.md'])assert.ok(files.includes(name),name);
  for(const file of ['.agents','.codex'])assert.ok(!fs.existsSync(path.join(temp,file)),file);
  assert.ok(fs.statSync(client('claude').directory).size>0);
  const status=JSON.parse(execFileSync(node,['workspace.mjs','agents','status'],{cwd:r,env,encoding:'utf8'}));
  assert(status.agents.some(a=>a.protocol==='external'&&a.available));
  assert(!status.preferred&&!status.installed);
  const verify=fileURLToPath(new URL('../runtime/test/verify-native-agents.mjs',import.meta.url));
  execFileSync(node,[verify,'--packaged',path.join(r,'agent')],{env,cwd:r,stdio:'inherit',timeout:180000});
  stats.nativeWorkflow=true;
  const records=fs.readdirSync(audit).flatMap(f=>fs.readFileSync(path.join(audit,f),'utf8').trim().split('\n').map(line=>JSON.parse(line)));
  const sources=[...new Set(records.map(e=>e.source).filter(Boolean))];
  assert(sources.some(s=>s.endsWith('editor.mjs')));
  assert(!sources.some(s=>engineFolder.test(s)));
  assert(!records.some(e=>e.blocked));
  stats.plugins=['Codex ZIP','Claude MCPB','MCP','Native Agent discovery'];
  stats.loaded=sources.length;stats.legacy=0;stats.externalConnections=0;
  fs.writeFileSync(path.join(out,'desktop.json'),JSON.stringify(stats,null,2));
  console.log('PASS Codex ZIP, Claude MCPB and manual setup without client changes',stats);
}finally{
  try{execFileSync(node,[agent,'stop'],{cwd:r,env,stdio:'ignore',timeout:10000});}
  catch(error){console.error('本地后台停止失败：'+error.message);}
  finally{
    server.close();
    try {await fs.promises.rm(temp,{recursive:true,force:true,maxRetries:10,retryDelay:300});}
    catch (error) {console.error('Temporary directory cleanup failed:',error.message);process.exitCode=1;}
  }
}
