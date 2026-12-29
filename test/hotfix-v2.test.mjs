import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {fixture} from './hotfix-fixture.mjs';
import {base,hotfixCommand,hotfixStore,preflight} from '../runtime/hotfix.mjs';
import {startEditor} from '../runtime/editor.mjs';
import {nodeFiles} from '../runtime/node-hotfix.mjs';
import {hash} from '../src/files.mjs';
import {loopbackTest} from './loopback.mjs';

function setup(t){
  const home=fs.mkdtempSync(path.join(os.tmpdir(),'VidBricks 补丁 '));
  t.after(()=>fs.rmSync(home,{recursive:true,force:true}));
  let body;
  const request=async()=>new Response(body);
  const {signed,key,store}=fixture(home,request);
  const patch=(n,files={},extra={})=>signed(n,files,{format:'vidbricks-hotfix-v2',...extra});
  return {home,store,patch,signed,serve:bytes=>{body=bytes;},other:()=>hotfixStore({home,key,request})};
}
const source=name=>fs.readFileSync(new URL('../runtime/'+name,import.meta.url),'utf8');
const translation="export async function translate(){return {count:42}}";

test('Node patches are opt-in, restricted by module, imports and interface',async t=>{
  const {store,patch,signed}=setup(t);
  const node={'node/translation.mjs':translation};
  await assert.rejects(store.install(signed(1,node)));
  await assert.rejects(store.install(signed(1,{},{rollout:50})));
  for(const name of ['node/../bin.mjs','node/editor.mjs','node/hotfix.mjs','node/host.mjs','node/translation.mjs/','node/trial.mjs'])
    await assert.rejects(store.install(patch(1,{[name]:translation})));
  for(const text of ['export const translate=3','export function other(){}','throw Error("test")',
    "import 'node:fs';"+translation,translation+';import(name)',translation+';require("fs")',
    "export * from '../src/files.mjs';"+translation,'const = 1'])
    await assert.rejects(store.install(patch(1,{'node/translation.mjs':text})));
  for(const dependency of ['./open-chats.mjs','../src/agent-connection.mjs']){
    const dispatcher='import '+JSON.stringify(dependency)+';\n'+source('assistant.mjs');
    await assert.rejects(store.install(patch(1,{'node/assistant.mjs':dispatcher})),/Unsupported Node hotfix dependency/);
  }
  assert.equal(store.status().highest,0);
  const all=Object.fromEntries([...nodeFiles].map(k=>[k,source(k.slice(5))]));
  await store.install(patch(1,all));
  assert.equal(store.status().sequence,1);
});

loopbackTest('live Node and AI endpoints switch revisions, pin running calls and restore built-ins',{timeout:15000},async t=>{
  const {home,store,patch,other}=setup(t);
  const directory=path.join(home,'project');
  fs.cpSync(new URL('../starter',import.meta.url),directory,{recursive:true,filter:file=>path.basename(file)!=='.vidbricks'});
  const runtime=other();
  const server=await startEditor({directory,hotfixes:runtime});
  t.after(()=>server.close());
  const job=await (await fetch(server.url+'/job')).json();
  const {version,revision,manifest,values,scene:{id}}=job;
  async function post(action,route='/ai'){
    const res=await fetch(server.url+route,{method:'POST',headers:{origin:server.url,'Content-Type':'application/json'},
      body:JSON.stringify({action,version,revision,id,doc:{manifest,values}})});
    const content=await res.text();
    assert.equal(res.status,200,content);
    return JSON.parse(content);
  }
  const status=()=>post('status','/batch');
  assert.equal(await status(),null);
  const batch=source('batch.mjs').replace('if(!this.record)return null;', 'if(!this.record)return {probe:1};');
  const dispatcher=source('assistant.mjs').replace("if(action==='history')","if(action==='history')return {probe:1};if(false)");
  await store.install(patch(1,{'node/batch.mjs':batch,'node/assistant.mjs':dispatcher,
    'node/translation.mjs':translation,'editor.css':'body{color:green}'}));
  assert.deepEqual(await status(),{probe:1});
  assert.deepEqual(await post('history'),{probe:1});
  assert.equal((await post('translate')).count,42);
  const page=await (await fetch(server.url)).text();
  assert.match(page,/data-hotfix="1"/);
  const [script]=page.match(/\/editor\.js\?p=1&boot=[a-f0-9-]+/);
  const bundle=await fetch(server.url+script);
  assert.equal(bundle.status,200);
  assert.doesNotMatch(await bundle.text(),/node:child_process|testHotfixGate|probe:1/);
  const {promise,resolve}=Promise.withResolvers();
  const gate=Promise.withResolvers();
  globalThis.testHotfixGate=()=>{resolve();return gate.promise;};
  t.after(()=>{gate.resolve();delete globalThis.testHotfixGate;});
  await store.install(patch(2,{'node/translation.mjs':translation.replace('return','await globalThis.testHotfixGate();return')}));
  assert.match(await (await fetch(server.url)).text(),/data-hotfix="0"/);
  const running=post('translate');
  await promise;
  await store.install(patch(3,{'node/translation.mjs':translation.replace('42','43')}));
  assert.equal((await post('translate')).count,43);
  gate.resolve();
  assert.equal((await running).count,42);
  assert.equal(await status(),null);
  assert.deepEqual(await post('history'),{turns:[],snapshots:[]});
  store.rollback(3);
  assert.equal((await post('translate')).count,42);
  assert.equal((await (await fetch(server.url+'/version')).json()).version,version);
  // Simulate a server whose installed dependency differs from the probe's.
  // The unavailable export fails during linking, before invoking the handler.
  await store.install(patch(4,{'node/translation.mjs':translation}));
  const current=runtime.current;
  runtime.current=excluded=>{
    const value=current(excluded);
    if(value?.sequence!==4)return value;
    return {...value,files:{'node/translation.mjs':{source:"import {missing} from './src/editions.mjs';"+translation}}};
  };
  assert.equal((await post('translate')).count,42);
  assert.equal(store.status().sequence,2);
  assert.equal(store.diagnose().fallback.outcome,'node-init');
  assert.equal(store.diagnose().revisions[0].reason,'node-init');
});

test('stable local rollout is enforced at check and offline install',async t=>{
  const {store,serve,other,patch}=setup(t);
  for(const rollout of [-1,101,1.5,'80',null])
    await assert.rejects(store.install(patch(1,{},{rollout})));
  serve(patch(1,{},{rollout:50}));
  await store.check();
  const {bucket}=store.diagnose();
  assert.ok(bucket>=0&&bucket<100);
  assert.equal(other().diagnose().bucket,bucket);
  const outside=patch(2,{},{rollout:bucket});
  serve(outside);
  assert.equal((await other().check()).digest,undefined);
  assert.equal(store.diagnose().check.outcome,'outside-rollout');
  await assert.rejects(store.install(outside));
  const inside=patch(3,{},{rollout:bucket+1});
  serve(inside);
  const candidate=await store.check();
  assert.equal(candidate.digest,hash(inside));
  assert.equal(other().status().sequence,0);
  await other().activate(candidate.digest);
  assert.equal(store.status().sequence,3);
});

test('fresh signed withdrawal skips staged, current and older revoked revisions across restarts',async t=>{
  const {store,patch,signed,serve,other}=setup(t);
  await store.install(signed(1));
  await store.install(patch(2));
  await store.install(patch(3));
  const staged=patch(4);
  serve(staged);
  const {digest}=await store.check();
  for(const revoke of [[],[5],[0],[1,1],['3'],null]){
    serve(patch(5,{},{revoke}));
    await assert.rejects(store.check());
  }
  const withdrawal=patch(5,{},{revoke:[2,3,4],rollout:0});
  serve(Buffer.from(withdrawal.toString().replace('[2,3,4]','[1,3,4]')));
  await assert.rejects(store.check());
  serve(patch(5,{},{revoke:[2,3,4],expires:0}));
  await assert.rejects(store.check());
  assert.equal(store.status().sequence,3);
  serve(withdrawal);
  const reply=await other().check();
  assert.equal(reply.digest,undefined);
  assert.deepEqual(store.status(),{version:base+'-p1',sequence:1,highest:3});
  await assert.rejects(store.activate(digest),/撤回|revoked/);
  await assert.rejects(other().install(staged),/撤回|revoked/);
  const report=await hotfixCommand('diagnose',null,other());
  assert.deepEqual(report.revoked,[2,3,4]);
  assert.equal(report.candidate.state,'revoked');
  assert.equal(report.check.outcome,'withdrawal');
  serve(patch(6,{},{rollout:100,revoke:[1,2,3,4]}));
  const next=await store.check();
  assert.equal(store.status().sequence,0);
  await store.activate(next.digest);
  store.rollback(6);
  assert.equal(other().status().sequence,0);
});

test('diagnostics distinguish damaged receipts, disabled versions and network failures without leaking data',async t=>{
  const {store,home,patch,serve}=setup(t);
  const first=patch(1,{'editor.css':'body{color:green}'});
  await store.install(first);
  await store.install(patch(2));
  store.rollback(2);
  const root=path.join(home,'hotfix',base),dir=path.join(root,fs.readdirSync(root)[0]);
  fs.unlinkSync(path.join(dir,hash(first)+'.json'));
  serve('private-error-detail');
  await assert.rejects(store.check());
  fs.writeFileSync(path.join(dir,'accepted-3.json'),'corrupt');
  const report=store.diagnose();
  assert.deepEqual(report.revisions.map(r=>r.state),['invalid','disabled','missing']);
  assert.equal(report.revisions[1].reason,'manual');
  assert.equal(report.check.outcome,'verify-failed');
  assert.doesNotMatch(JSON.stringify(report),/private-error-detail|color:green/);
  assert(!JSON.stringify(report).includes(home));
});

loopbackTest('a live batch keeps its controls until completion, then picks up the new queue',async t=>{
  const {home,store,patch}=setup(t);
  const directory=path.join(home,'project');
  fs.cpSync(new URL('../starter',import.meta.url),directory,{recursive:true,filter:file=>path.basename(file)!=='.vidbricks'});
  const server=await startEditor({directory,hotfixes:store});
  t.after(()=>server.close());
  const {version,revision}=await (await fetch(server.url+'/job')).json();
  async function send(action){
    const res=await fetch(server.url+'/batch',{method:'POST',headers:{origin:server.url,'Content-Type':'application/json'},
      body:JSON.stringify({action,version,revision})});
    assert.equal(res.status,200);
    return res.json();
  }
  const queue=n=>patch(n,{'node/batch.mjs':`
    export function progress(){}
    export class BatchQueue {
      busy=false;
      start(){this.busy=true;return this.status();}
      status(){return {revision:${n},busy:this.busy};}
      command(action){if(action==='cancel')this.busy=false;return this.status();}
      close(){}
    }`});
  await store.install(queue(1));
  assert.deepEqual(await send('start'),{revision:1,busy:true});
  await store.install(queue(2));
  assert.deepEqual(await send('status'),{revision:1,busy:true});
  assert.deepEqual(await send('cancel'),{revision:1,busy:false});
  assert.deepEqual(await send('status'),{revision:2,busy:false});
});

test('signer and client reject executable initialization, unsafe imports and invalid queue contracts',async t=>{
  const {patch,store}=setup(t);
  const invalid=[
    'await Promise.resolve();'+translation,
    'const start=Date.now();'+translation,
    'export function then(){}'+translation,
    'export class Extra {static {}}'+translation,
    "export function translate(){return process.cwd()}",
    "export function translate(){return import('node:path')}",
    "export function translate(){return import('./src/' + 'editions.mjs')}"
  ];
  for(const source of invalid){
    const bytes=patch(1,{'node/translation.mjs':source});
    await assert.rejects(preflight(JSON.parse(bytes).payload,{signing:true}));
    await assert.rejects(store.install(bytes));
  }
  await assert.rejects(store.install(patch(1,{'node/batch.mjs':source('batch.mjs').replace('get busy()','get inactive()')})));
  assert.equal(store.status().highest,0);
});

test('older replies, conflicting payloads and a replacement during preflight cannot change consent',async t=>{
  const {store,patch,serve,other}=setup(t);
  const newer=patch(2,{'node/translation.mjs':translation});
  serve(newer);
  const {digest}=await store.check();
  serve(patch(1));
  await assert.rejects(other().check());
  serve(patch(2));
  await assert.rejects(other().check());
  assert.equal(store.diagnose().candidate.sequence,2);
  const active=assert.rejects(store.activate(digest),/候选|changed/);
  serve(patch(3));
  const next=await other().check();
  await active;
  assert.equal(store.status().highest,0);
  assert.equal((await store.activate(next.digest)).sequence,3);
});

test('revocations remain effective during a full upgrade and do not stage code',async t=>{
  const {store,patch,serve,other}=setup(t);
  await store.install(patch(1));
  serve(patch(2,{'node/translation.mjs':translation},{revoke:[1]}));
  const info=await hotfixCommand('revocations',null,other());
  assert.equal(info.sequence,0);
  assert.equal(info.digest,undefined);
  assert.equal(store.diagnose().candidate,undefined);
  assert.equal(store.diagnose().check.outcome,'withdrawal');
  assert.equal(store.status().sequence,0);
  const next=await store.check();
  assert.equal((await store.activate(next.digest)).sequence,2);
});

loopbackTest('live editor stops serving stylesheets and scripts after a withdrawal',async t=>{
  const {home,store,patch,serve}=setup(t);
  const directory=path.join(home,'project');
  fs.cpSync(new URL('../starter',import.meta.url),directory,{recursive:true,filter:file=>path.basename(file)!=='.vidbricks'});
  const server=await startEditor({directory,hotfixes:store});
  t.after(()=>server.close());
  await store.install(patch(1,{'editor.css':'body{color:green}'}));
  const page=await (await fetch(server.url)).text();
  const [script]=page.match(/\/editor\.js\?p=1&boot=[a-f0-9-]+/);
  serve(patch(2,{},{revoke:[1],rollout:0}));
  await store.check();
  for(const resource of [script,'/editor.css?p=1'])
    assert.equal((await fetch(server.url+resource)).status,409);
  assert.match(await (await fetch(server.url)).text(),/data-hotfix="0"/);
});

test('cached payloads are immutable and untrusted metadata cannot leak through diagnostics',async t=>{
  const {store,patch,home}=setup(t);
  await store.install(patch(1,{'node/translation.mjs':translation}));
  assert.throws(()=>{store.current().files['node/translation.mjs'].source='replaced';},TypeError);
  const root=path.join(home,'hotfix',base),dir=path.join(root,fs.readdirSync(root)[0]);
  store.rollback(1);
  fs.writeFileSync(path.join(dir,'last-install.json'),JSON.stringify({at:1,outcome:'private-detail'}));
  fs.writeFileSync(path.join(dir,'p1.disabled'),JSON.stringify({reason:'private-detail'}));
  fs.writeFileSync(path.join(dir,'cohort'),'bad');
  const report=store.diagnose();
  assert.equal(report.error,'cohort');
  assert.doesNotMatch(JSON.stringify(report),/private-detail/);
  await assert.rejects(store.install(patch(2,{},{rollout:99})),/cohort/);
});

test('linked hotfix directories cannot redirect installation or diagnostic writes',async t=>{
  const {store,patch,home,serve}=setup(t);
  const target=path.join(home,'elsewhere');
  fs.mkdirSync(target);
  fs.symlinkSync(target,path.join(home,'hotfix'),'junction');
  const bytes=patch(1);
  serve(bytes);
  await assert.rejects(store.install(bytes),/directory/);
  await assert.rejects(store.check(),/directory/);
  assert.equal(store.current(),undefined);
  assert.equal(store.diagnose().error,'storage');
  assert.deepEqual(fs.readdirSync(target),[]);
});

test('a corrupted latest receipt allows fallback and withdrawal but never lowers the install watermark',async t=>{
  const {home,store,patch,serve}=setup(t);
  await store.install(patch(1));
  await store.install(patch(5));
  const root=path.join(home,'hotfix',base),dir=path.join(root,fs.readdirSync(root)[0]);
  fs.writeFileSync(path.join(dir,'accepted-2.json'),'corrupt');
  assert.equal(store.status().sequence,1);
  assert.equal(store.status().highest,null);
  assert.equal(store.diagnose().highest,null);
  serve(patch(3));
  assert.equal((await store.check()).digest,undefined);
  await assert.rejects(store.install(patch(3)),/receipt/);
  serve(patch(6,{},{revoke:[1],rollout:0}));
  assert.equal((await store.check()).sequence,0);
});

test('a copied receipt cannot activate a zero-rollout package or a withdrawal',async t=>{
  const {home,store,patch}=setup(t);
  await store.install(patch(1));
  const root=path.join(home,'hotfix',base),dir=path.join(root,fs.readdirSync(root)[0]);
  const bytes=patch(2,{'node/translation.mjs':translation},{rollout:0});
  const digest=hash(bytes);
  fs.writeFileSync(path.join(dir,digest+'.json'),bytes);
  fs.writeFileSync(path.join(dir,'accepted-2.json'),JSON.stringify({sequence:2,digest}));
  assert.equal(store.current().sequence,1);
  assert.equal(store.diagnose().revisions[0].state,'outside-rollout');
});
