// Run against an extracted release, never the developer's project or account.
import {spawn,execFileSync} from 'node:child_process';
import {createInterface} from 'node:readline';
import {once} from 'node:events';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
const win=process.platform==='win32';
const r=path.resolve(process.argv[2],win?'.':'Contents/Resources');
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'studio-library-'));
const root=path.join(temp,'测试 工程');
const server=net.createServer().listen(0,'127.0.0.1');
await once(server,'listening');
const env={HOME:temp,USERPROFILE:temp,TEMP:temp,TMP:temp,TMPDIR:temp,
  PATH:win?path.join(process.env.SystemRoot,'System32'):'/usr/bin:/bin',
  REMOTION_AGENT_SYSTEM_PI:'off',npm_config_cache:path.join(temp,'empty-cache'),
  REMOTION_AGENT_HOME:path.join(temp,'state'),REMOTION_AGENT_PORT:String(server.address().port),npm_config_offline:'true'};
if(win){
  for(const key of ['SystemRoot','WINDIR','ComSpec','PATHEXT','ProgramFiles','ProgramFiles(x86)','ProgramData','PROCESSOR_ARCHITECTURE'])if(process.env[key])env[key]=process.env[key];
  env.UV_THREADPOOL_SIZE='12';
  env.APPDATA=path.join(temp,'Roaming');env.LOCALAPPDATA=path.join(temp,'Local');
  for(const p of [env.APPDATA,env.LOCALAPPDATA])fs.mkdirSync(p);
}
await new Promise(done=>server.close(done));
const node=path.join(r,win?'runtime/node.exe':'runtime/node');
const agent=path.join(r,'agent/bin.mjs');
const inspect=folder=>JSON.parse(execFileSync(node,['workspace.mjs','inspect',folder],{cwd:r,env,encoding:'utf8',timeout:15000}));
async function open(mode){
  const start=performance.now();
  let prepared=false;
  const child=spawn(node,['workspace.mjs',mode,root],{cwd:r,env,stdio:['pipe','pipe','inherit']});
  const closed=once(child,'exit');
  const timer=setTimeout(()=>child.kill(),150000);
  let ready=false;
  try{
    for await(const line of createInterface({input:child.stdout})){
      const msg=JSON.parse(line);
      if(msg.error)throw Error(msg.error);
      if(msg.progress){
        if(msg.percent!=null){
          assert.ok(Number.isInteger(msg.percent)&&msg.percent>=0&&msg.percent<=100);
          if(msg.percent===100)prepared=true;
        }
        console.log(mode,Math.round(performance.now()-start)+'ms',msg.progress,msg.percent??'');
      }
      if(!msg.ready)continue;
      if(win)assert.equal(prepared,mode==='new','Windows should prepare the bundled runtime only once');
      console.log(mode,'ready',Math.round(performance.now()-start)+'ms');
      const u=new URL(msg.ready);
      assert.equal(u.pathname,'/LayeredScene');
      const response=await fetch(u.origin+u.pathname,{signal:AbortSignal.timeout(45000)});
      assert.equal(response.status,200);
      await response.text();
      const token=new URLSearchParams(u.hash.slice(1)).get('remotion-agent');
      async function post(route,body={}){
        const res=await fetch('http://127.0.0.1:'+env.REMOTION_AGENT_PORT+'/refine/'+route,{
          method:'POST',body:JSON.stringify(body),signal:AbortSignal.timeout(15000),
          headers:{'content-type':'application/json',origin:u.origin,authorization:'Bearer '+token}});
        const data=await res.json();
        assert.equal(res.status,200,data.error);
        return data;
      }
      const {catalog,revision,values}=await post('read');
      assert.equal(catalog[0].layerVersion,1);
      assert.equal(catalog[0].objects.length,10);
      if(mode==='new'){
        values.positions['scene:title']=[37,9];
        assert.notEqual((await post('save',{revision,values})).revision,revision);
      }else assert.deepEqual(values.positions['scene:title'],[37,9]);
      ready=true;
      break;
    }
  }finally{child.stdin.end();await closed;clearTimeout(timer);}
  const [code,signal]=await closed;
  assert.ok(ready,`${mode} exited before ready: code=${code}, signal=${signal}`);
  assert.equal(code,0,`${mode} shutdown: code=${code}, signal=${signal}`);
  console.log(mode,'Studio + edit persistence OK');
}
try{
  await open('new');
  assert.equal(inspect(root).install,false);
  if(win){
    console.log('Checking portable launcher');
    const result=execFileSync(env.ComSpec,['/d','/s','/c','""'+path.join(r,'Studio.cmd')+'" -InspectProject "'+root+'""'],
      {cwd:path.dirname(temp),env,windowsVerbatimArguments:true,encoding:'utf8',stdio:['ignore','pipe','inherit'],timeout:45000});
    assert.equal(JSON.parse(result.trim().replace(/^\uFEFF/, '')).composition,'LayeredScene');
    console.log('Portable launcher OK');
  }
  await open('open');
  const other=path.join(temp,'ordinary');
  fs.mkdirSync(other);fs.mkdirSync(path.join(other,'src'));fs.writeFileSync(path.join(other,'src/index.tsx'),'');
  fs.writeFileSync(path.join(other,'package.json'),JSON.stringify({dependencies:{remotion:'4','@remotion/cli':'4',react:'19','react-dom':'19'}}));
  assert.equal(inspect(other).entry,'./src/index.tsx');assert.equal(inspect(other).install,true);
  fs.writeFileSync(path.join(other,'remotion-agent-project.json'),JSON.stringify({entry:'../测试 工程/src/index.jsx'}));
  assert.equal(inspect(other).pick,true);
  const browserArgs=process.argv[3]?['--browser-executable='+process.argv[3]]:[];
  const cli=(...args)=>execFileSync(node,[agent,...args],{env,cwd:root,stdio:'inherit',timeout:300000});
  cli('check','--layers');
  cli('preview','preview.png','--frame=3',...browserArgs);
  cli('render','sample.mp4','--frames=0-5','--concurrency=1',...browserArgs);
  assert.equal(fs.readFileSync(path.join(root,'preview.png')).toString('hex',0,8),'89504e470d0a1a0a');
  assert.equal(fs.readFileSync(path.join(root,'sample.mp4')).toString('ascii',4,8),'ftyp');
  for(const file of ['.pi','.agents','.claude','.codex','state/plugins','state/client-plugins','测试 工程/node_modules/@earendil-works/pi-coding-agent'])assert.ok(!fs.existsSync(path.join(temp,file)),file);
  console.log('PASS independent editing, PNG and MP4 without AI');
  const client = action => JSON.parse(execFileSync(node,['workspace.mjs','clients',action],{cwd:r,env,encoding:'utf8'}));
  assert.match(client('marketplace').clipboard,/github\.com\/gobelieve0905\/remotion-studio-agent/);
  assert.match(client('mcp').clipboard,/^\[mcp_servers\.studio\]/);
  const {directory} = client('codex');
  const files = execFileSync(win?'tar.exe':'/usr/bin/unzip',win?['-tf',path.basename(directory)]:['-Z1',directory],{cwd:path.dirname(directory),encoding:'utf8'}).trim().split(/\r?\n/);
  for(const name of ['.agents/plugins/marketplace.json','.codex-plugin/plugin.json','.mcp.json','start.mjs','skills/studio-editor/SKILL.md'])assert.ok(files.includes(name),name);
  for(const file of ['.agents','.codex'])assert.ok(!fs.existsSync(path.join(temp,file)),file);
  console.log('PASS Codex plugin ZIP and manual setup without client changes');
}finally{
  try{execFileSync(node,[agent,'stop'],{cwd:r,env,stdio:'ignore',timeout:10000});}
  finally{
    try {await fs.promises.rm(temp,{recursive:true,force:true,maxRetries:10,retryDelay:300});}
    catch (error) {console.error('Temporary directory cleanup failed:',error.message);process.exitCode=1;}
  }
}
