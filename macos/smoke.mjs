import {spawn,execFileSync} from 'node:child_process';
import {createInterface} from 'node:readline';
import {once} from 'node:events';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
const r=path.resolve(process.argv[2],'Contents/Resources');
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'studio-library-'));
const root=path.join(temp,'测试 工程');
const server=net.createServer().listen(0,'127.0.0.1');await once(server,'listening');
const env={HOME:temp,REMOTION_AGENT_SYSTEM_PI:'off',npm_config_cache:path.join(temp,'empty-cache'),PATH:'/usr/bin:/bin',REMOTION_AGENT_HOME:path.join(temp,'state'),REMOTION_AGENT_PORT:String(server.address().port),npm_config_offline:'true'};
await new Promise(done=>server.close(done));
const node=path.join(r,'runtime/node');
const inspect=folder=>JSON.parse(execFileSync(node,['workspace.mjs','inspect',folder],{cwd:r,env,encoding:'utf8'}));
async function open(mode){
 const child=spawn(node,['workspace.mjs',mode,root],{cwd:r,env,stdio:['pipe','pipe','ignore']});
 const closed=once(child,'exit');
 const timer=setTimeout(()=>child.kill(),60000);
 let ready=false;
 try{
  for await(const line of createInterface({input:child.stdout})){
   const msg=JSON.parse(line);if(msg.error)throw Error(msg.error);
   if(msg.progress)console.log(msg.progress);
   if(!msg.ready)continue;
   const u=new URL(msg.ready);assert.equal(u.pathname,'/LayeredScene');
   const response=await fetch(u.origin+u.pathname);assert.equal(response.status,200);
   const token=new URLSearchParams(u.hash.slice(1)).get('remotion-agent');
   const binding=await fetch('http://127.0.0.1:'+env.REMOTION_AGENT_PORT+'/refine/read',{method:'POST',body:'{}',headers:{'content-type':'application/json',origin:u.origin,authorization:'Bearer '+token}});
   assert.equal(binding.status,200);const catalog=(await binding.json()).catalog[0];assert.equal(catalog.layerVersion,1);assert.equal(catalog.objects.length,10);
   const responseModels=await fetch('http://127.0.0.1:'+env.REMOTION_AGENT_PORT+'/models',{method:'POST',body:'{}',headers:{'content-type':'application/json',origin:u.origin,authorization:'Bearer '+token}});
   assert.equal(responseModels.status,200);assert.deepEqual((await responseModels.json()).models,[]);
   assert(!fs.existsSync(path.join(root,'node_modules/@earendil-works/pi-coding-agent')));
   ready=true;break;
  }
 }finally{child.stdin.end();await closed;clearTimeout(timer);}
 assert.ok(ready);console.log(mode,'Studio + bound Agent OK');
}
try{
 await open('new');assert.equal(inspect(root).install,false);
 await open('open');
 const other=path.join(temp,'ordinary');fs.mkdirSync(other);fs.mkdirSync(path.join(other,'src'));fs.writeFileSync(path.join(other,'src/index.tsx'),'');fs.writeFileSync(path.join(other,'package.json'),JSON.stringify({dependencies:{remotion:'4','@remotion/cli':'4',react:'19','react-dom':'19'}}));
 assert.equal(inspect(other).entry,'./src/index.tsx');assert.equal(inspect(other).install,true);
 fs.writeFileSync(path.join(other,'remotion-agent-project.json'),JSON.stringify({entry:'../测试 工程/src/index.jsx'}));assert.equal(inspect(other).pick,true);
 console.log('ordinary project, missing dependencies and invalid entry OK');
}finally{
 execFileSync(node,['agent/bin.mjs','stop'],{cwd:r,env,stdio:'ignore',timeout:7000});
 fs.rmSync(temp,{recursive:true,force:true});
}
