import {loopbackTest} from './loopback.mjs';
import assert from 'node:assert/strict';
import {execFile,spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {promisify} from 'node:util';
import fs from 'node:fs';
import net from 'node:net';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {once} from 'node:events';
import {legacyPackage} from '../src/legacy-identity.mjs';
import {protocol} from '../src/state.mjs';

const exec=promisify(execFile);
const start="import {daemon} from './src/daemon-client.mjs';const d=await daemon();console.log(d.pid)";
async function fixture(t,server) {
  const home=fs.mkdtempSync(path.join(os.tmpdir(),'vidbricks-daemon-'));
  const state=path.join(home,'.vidbricks');
  fs.mkdirSync(state);
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const port=server.address().port;
  const env={...process.env,HOME:home,USERPROFILE:home,VIDBRICKS_HOME:state,VIDBRICKS_PORT:String(port),VIDBRICKS_LANGUAGE:'zh'};
  const run=(...args)=>exec(process.execPath,args,{cwd:path.resolve(import.meta.dirname,'..'),env,timeout:22000});
  const file=path.join(state,'daemon.json');
  const read=()=>JSON.parse(fs.readFileSync(file));
  t.after(async()=>{
    if(fs.existsSync(file)&&read().pid!==process.pid)await run('bin.mjs','stop');
    server.close();
    await fs.promises.rm(home,{recursive:true,force:true,maxRetries:10,retryDelay:200});
  });
  return {run,home,state,file,read,port,env};
}

for(const legacy of [true,false]) loopbackTest('automatic port fallback: '+(legacy?'older service':'unrelated listener'),async t=>{
  let hits=0;
  const server=net.createServer(socket=>{hits++;socket.destroy();});
  const {run,home,state,file,read,port}=await fixture(t,server);
  const old=path.join(home,'.'+legacyPackage);
  if(legacy){
    fs.mkdirSync(old);
    fs.writeFileSync(path.join(old,'daemon.json'),JSON.stringify({pid:process.pid,protocol:10,port,token:'a'.repeat(64)}));
  }
  fs.writeFileSync(file,JSON.stringify({pid:2147483647,token:'b'.repeat(64),protocol}));
  const lock=path.join(state,'daemon.start');
  fs.mkdirSync(lock);
  if(!legacy){
    const marker=path.join(lock,'owner-'+crypto.randomUUID());
    fs.writeFileSync(marker,'');
    fs.utimesSync(marker,0,0);
  }
  fs.utimesSync(lock,0,0);
  const attempts=await Promise.allSettled(Array.from({length:3},()=>run('--input-type=module','-e',start)));
  const failed=attempts.find(r=>r.status==='rejected');
  if(failed){
    const log=path.join(state,'daemon.log');
    if(fs.existsSync(log))t.diagnostic(fs.readFileSync(log,'utf8').slice(-1800));
    throw failed.reason;
  }
  const runs=attempts.map(r=>r.value);
  assert(!fs.existsSync(lock));
  const info=read();
  assert.notEqual(info.port,port);
  assert.equal(info.conflict,legacy?'legacy':'occupied');
  for(const result of runs) assert.equal(Number(result.stdout),info.pid);
  assert.match(runs.map(r=>r.stderr).join(''),legacy?/旧版后台/:/端口/);
  const plugin=await run('--input-type=module','-e',"import {studio} from './src/app-plugin.mjs';console.log(JSON.stringify(await studio.projects()))");
  assert.equal(plugin.stdout.trim(),'[]');
  await run('bin.mjs','stop');
  assert.equal(hits,0);
  assert(server.listening);
  assert.equal(fs.existsSync(file),false);
});

loopbackTest('temporary file sharing errors while recovering and releasing a startup lock do not orphan the service',async t=>{
  const {run,state,read}=await fixture(t,net.createServer(socket=>socket.destroy()));
  const lock=path.join(state,'daemon.start');
  fs.mkdirSync(lock);
  fs.utimesSync(lock,0,0);
  const {stdout}=await run('--input-type=module','-e',`
    import fs from 'node:fs';
    import path from 'node:path';
    const lock=path.join(process.env.VIDBRICKS_HOME,'daemon.start');
    const transient=[['lstatSync','EPERM'],['readdirSync','EACCES'],['renameSync','EBUSY'],
      ['unlinkSync','EPERM'],['rmdirSync','EBUSY']];
    for(const [method] of transient){
      const original=fs[method];
      fs[method]=function(file,...args){
        if(transient[0]?.[0]===method&&(file===lock||args[0]===lock||path.dirname(file)===lock)){
          const [,code]=transient.shift();
          throw Object.assign(Error(code),{code,syscall:method});
        }
        return original.call(this,file,...args);
      };
    }
    ${start}
    if(transient.length)throw Error(JSON.stringify(transient));
  `);
  assert.equal(Number(stdout),read().pid);
  assert(!fs.readdirSync(state).some(name=>name.startsWith('daemon.start')));
  assert.equal((await run('--input-type=module','-e',start)).stdout,stdout);
});

loopbackTest('failed startup identifies the failing operation without changing an inaccessible lock',async t=>{
  const {run,state,file}=await fixture(t,net.createServer(socket=>socket.destroy()));
  const lock=path.join(state,'daemon.start');
  fs.mkdirSync(lock);
  fs.writeFileSync(path.join(lock,'other'),'keep');
  fs.utimesSync(lock,0,0);
  await assert.rejects(run('--input-type=module','-e',`
    import fs from 'node:fs';
    fs.readdirSync=()=>{throw Object.assign(Error('private trace'),{code:'EIO',syscall:'scandir'});};
    ${start}
  `),e=>/scandir.*EIO/.test(e.stderr)&&!e.stderr.includes('private trace'));
  assert(!fs.existsSync(file));
  assert.equal(fs.readFileSync(path.join(lock,'other'),'utf8'),'keep');
  assert.deepEqual(fs.readdirSync(state),['daemon.start']);
});

loopbackTest('same data directory with incompatible live service blocks a second writer',async t=>{
  const server=http.createServer((req,res)=>{
    req.resume();
    res.end(JSON.stringify({pid:process.pid,protocol:protocol-1}));
  });
  const {run,file}=await fixture(t,server);
  const original=JSON.stringify({pid:process.pid,protocol:protocol-1,token:'f'.repeat(64)});
  fs.writeFileSync(file,original);
  await assert.rejects(run('--input-type=module','-e',start),e=>e.stderr.includes('同一数据目录'));
  assert.equal(fs.readFileSync(file,'utf8'),original);
});

loopbackTest('legacy service requires explicit consent, respects busy refusal and rechecks identity', {skip:!['darwin','win32'].includes(process.platform)},async t=>{
  let stops=0,busy=false;
  const token='d'.repeat(64);
  const server=http.createServer((req,res)=>{
    req.resume();
    assert.equal(req.headers.authorization,'Bearer '+token);
    if(req.url==='/admin/ping')return res.end(JSON.stringify({pid:process.pid,protocol:10}));
    assert.equal(req.url,'/admin/stop');
    stops++;
    if(busy)res.writeHead(400);
    res.end(JSON.stringify(busy?{error:'还有任务正在运行'}:{ok:true}));
  });
  const {run,home,port,env}=await fixture(t,server);
  const old=path.join(home,'.'+legacyPackage);
  fs.mkdirSync(old);
  const file=path.join(old,'daemon.json');
  fs.writeFileSync(file,JSON.stringify({pid:process.pid,protocol:10,port,token}));
  // The desktop Cancel button closes stdin. This must not create a folder
  // or turn the cancellation into an "operation aborted" error.
  const target=path.join(home,'cancelled');
  const worker=spawn(process.execPath,['macos/workspace.mjs','new',target],{
    cwd:path.resolve(import.meta.dirname,'..'),env,timeout:18000,stdio:['pipe','pipe','inherit']
  });
  const closed=once(worker,'close');
  const messages=[];
  for await(const line of createInterface({input:worker.stdout})){
    messages.push(JSON.parse(line));
    worker.stdin.end();
  }
  assert.equal((await closed)[0],0);
  assert.equal(messages.length,1);
  assert.equal(messages[0].legacyChoice,true);
  assert(!fs.existsSync(target));
  async function choose(...answers){
    const result=await run('--input-type=module','-e',`
      import {resolveLegacy} from './src/legacy-daemon.mjs';
      const answers=${JSON.stringify(answers)},prompts=[];
      const proceed=await resolveLegacy(async q=>{prompts.push(q);return answers.shift()});
      console.log(JSON.stringify({proceed,prompts}));
    `);
    assert(!result.stdout.includes(token));
    return JSON.parse(result.stdout);
  }
  assert.equal((await choose('cancel')).proceed,false);
  assert.equal((await choose('keep')).proceed,true);
  assert.equal(stops,0);
  busy=true;
  const retry=await choose('stop','keep');
  assert.equal(retry.proceed,true);
  assert.equal(retry.prompts[1].canStop,false);
  assert.match(retry.prompts[1].message,/任务/);
  assert.equal(stops,1);
  busy=false;
  assert.equal((await choose('stop')).proceed,true);
  assert.equal(stops,2);
  await assert.rejects(run('--input-type=module','-e',`
    import {resolveLegacy} from './src/legacy-daemon.mjs';
    import fs from 'node:fs';
    await resolveLegacy(async()=>{fs.unlinkSync(${JSON.stringify(file)});return 'stop'});
  `),e=>e.stderr.includes('后台状态已变化'));
  assert.equal(stops,2);
});
