import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {hash} from '../src/files.mjs';
import {fixture} from './hotfix-fixture.mjs';
import {base,decode,hotfixCommand,hotfixStore} from '../runtime/hotfix.mjs';
import {startEditor} from '../runtime/editor.mjs';
import {loopbackTest} from './loopback.mjs';

function temp(t){
  const home=fs.mkdtempSync(path.join(os.tmpdir(),'vidbricks-hotfix-'));
  t.after(()=>fs.rmSync(home,{recursive:true,force:true}));
  return home;
}
function installedDir(home){
  const root=path.join(home,'hotfix',base);
  return path.join(root,fs.readdirSync(root)[0]);
}
const css={'editor.css':'body {color: green}'};

test('only signed, current, compatible editor assets are admitted',async t=>{
  const home=temp(t);
  const {store,signed,key}=fixture(home);
  const good=signed(1,css);
  assert.throws(()=>decode(good)); // Publisher key is never taken from the payload.
  assert.throws(()=>decode(Buffer.from(good.toString().replace('green','black')),{key}));
  assert.throws(()=>decode(Buffer.from(good.toString().replace('==','==!')),{key}));
  for(const bytes of [signed(1,css,{expires:0}),signed(1,css,{base:'99.0.0'}),signed(0,css),
    signed(1,css,{files:{'editor.css':{source:'abc',sha256:'wrong'}}}),
    signed(1,{'../editor.mjs':'throw 1'}),signed(1,{'new.mjs':'throw 1'}),signed(1,{'editor.css':'a'.repeat(270000)}),
    signed(1,{'index.mjs':"import pkg from '../../../package.json'; console.log(pkg)"}),
    signed(1,{'index.mjs':'window.test=true','ui.mjs':'const = ;'}),
    signed(1,{'index.mjs':'const = ;'}),signed(1,{'editor.css':'.test { color: red;'}),
    Buffer.alloc(1024*1024+1)])await assert.rejects(store.install(bytes));
  assert.equal(store.status().highest,0);
  assert.deepEqual(fs.readdirSync(home),[]);
});

test('check stages only, consent binds to a digest and rollback blocks replay',async t=>{
  const home=temp(t);
  let response;
  const {store,key,signed}=fixture(home,async(url,options)=>{
    assert(url.endsWith('/updates/editor/'+base+'.json'));
    assert.equal(options.redirect,'error');
    return response;
  });
  response=new Response(null,{status:404});
  assert.equal((await store.check()).sequence,0);
  response=new Response(null,{status:403});
  await assert.rejects(store.check(),/403/);
  response=new Response(Buffer.alloc(1024*1024+1));
  await assert.rejects(store.check(),/MiB/);
  response=new Response(signed(1,css));
  const candidate=await store.check();
  assert.equal(store.current(),undefined);
  assert.equal(candidate.version,base+'-p1');
  await assert.rejects(store.activate('wrong'));
  await store.activate(candidate.digest);
  assert.equal(hotfixStore({home,key}).current().sequence,1);
  await store.install(signed(3,{'ui.mjs':fs.readFileSync(new URL('../runtime/src/editor/ui.mjs',import.meta.url),'utf8')}));
  assert.equal(store.current().files['editor.css'],undefined);
  assert.equal((await hotfixCommand('rollback',null,store)).sequence,1);
  await assert.rejects(store.install(signed(2,css)));
  response=new Response(signed(3,css));
  const reverted=await store.check();
  assert.equal(reverted.digest,undefined);
  assert.ok(reverted.message.includes(base+'-p1'));
  const latest=signed(4,css);
  await store.install(latest);
  fs.writeFileSync(path.join(installedDir(home),hash(latest)+'.json'),'corrupt');
  assert.equal(store.current().sequence,1);
  assert.equal(store.status().highest,4);
});

loopbackTest('patched editor and fallback keep project and rendering versions stable',async t=>{
  const home=temp(t);
  const {store,signed}=fixture(home);
  const server=await startEditor({hotfixes:store});
  t.after(()=>server.close());
  const get=route=>fetch(server.url+route);
  const before=await (await get('/job')).json();
  const original=await (await get('/editor.js')).text();
  await store.install(signed(1,{...css,'index.mjs':'window.vidbricks = "patched-editor"'}));
  assert.equal((await (await get('/version')).json()).hotfix,1);
  const boot=async()=>{
    const html=await (await get('/')).text();
    assert.match(html,/data-hotfix="1"/);
    return html.match(/boot=([a-f0-9-]{36})/)[1];
  };
  const load=ticket=>get('/editor.js?p=1&boot='+ticket);
  const report=(ticket,name='failed',origin=server.url)=>fetch(server.url+'/hotfix/'+name,{
    method:'POST',headers:{'Content-Type':'application/json',origin},body:ticket});
  assert.equal((await report('1')).status,409);
  assert.equal((await report(await boot(),'retry')).status,200); // Interrupted before loading JS.
  const first=await boot();
  assert.match(await (await load(first)).text(),/patched-editor/);
  assert.equal(await (await get('/editor.css?p=1')).text(),css['editor.css']);
  assert.deepEqual(await (await get('/job')).json(),{...before,identity:{...before.identity,sequence:1}});
  assert.equal((await report(first,'failed','https://example.com')).status,403);
  assert.equal((await report(first,'ready')).status,200);
  assert.equal((await report(first)).status,409);
  assert.equal(store.current().sequence,1);
  const second=await boot();
  await (await load(second)).text();
  assert.equal((await report(second)).status,200);
  assert.equal((await report(second)).status,409);
  assert.match(await (await get('/')).text(),/data-hotfix="0"/);
  assert.equal(await (await get('/editor.js?p=0')).text(),original);
  assert.deepEqual(await (await get('/job')).json(),before);
});

test('only accepted revisions count, isolated by publisher, even after a missing package',async t=>{
  const home=temp(t);
  const {store,key,signed}=fixture(home);
  const bytes=signed(1,css);
  await store.install(bytes);
  const dir=installedDir(home);
  fs.writeFileSync(path.join(dir,'p999999.json'),signed(999999,css));
  fs.writeFileSync(path.join(dir,'p888888.json'),'corrupt');
  assert.equal(store.status().highest,1);
  fs.unlinkSync(path.join(dir,hash(bytes)+'.json'));
  assert.deepEqual(hotfixStore({home,key}).status(),{version:base,sequence:0,highest:1});
  await assert.rejects(store.install(bytes));
  await store.install(signed(2,css));
  const other=fixture(home);
  assert.equal(other.store.status().highest,0);
  await other.store.install(other.signed(1));
  assert.equal(store.status().sequence,2);
});

test('concurrent installs and checks never substitute a different patch',async t=>{
  const home=temp(t);
  let response;
  const {store,key,signed}=fixture(home,async()=>response);
  response=new Response(signed(1,css));
  const first=await store.check();
  response=new Response(signed(2,css));
  const second=await store.check();
  await assert.rejects(store.activate(first.digest));
  assert.equal(store.current(),undefined);
  const other=hotfixStore({home,key});
  const results=await Promise.allSettled([store.activate(second.digest),other.activate(second.digest)]);
  assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
  assert.equal(store.status().highest,2);
  const batch=await Promise.allSettled([store.install(signed(3)),other.install(signed(4))]);
  assert.equal(batch[1].status,'fulfilled');
  assert.equal(store.status().sequence,4);
  await assert.rejects(other.install(signed(3)));
});

loopbackTest('a stale boot cannot disable a replacement and a read-only cache can fall back locally',async t=>{
  const {store,signed}=fixture(temp(t));
  const server=await startEditor({hotfixes:store});
  t.after(()=>server.close());
  const begin=async n=>{
    const html=await (await fetch(server.url)).text();
    const ticket=html.match(/boot=([a-f0-9-]{36})/)[1];
    const script=await fetch(server.url+'/editor.js?p='+n+'&boot='+ticket);
    assert.equal(script.status,200);
    await script.text();
    return ()=>fetch(server.url+'/hotfix/failed',{method:'POST',headers:{
      'Content-Type':'application/json',origin:server.url},body:ticket});
  };
  await store.install(signed(1,css));
  const stale=await begin(1);
  await store.install(signed(2,css));
  await stale();
  assert.equal(store.status().sequence,2);
  const fail=await begin(2);
  store.rollback=()=>{throw Error('simulated read-only cache');};
  assert.equal((await fail()).status,200);
  assert.equal((await (await fetch(server.url+'/version')).json()).hotfix,1);
  assert.match(await (await fetch(server.url)).text(),/data-hotfix="1"/);
  assert.equal(store.status().sequence,2);
});

loopbackTest('interrupted script requests fall back locally without disabling other projects',async t=>{
  const {store,signed}=fixture(temp(t));
  await store.install(signed(1,css));
  const server=await startEditor({hotfixes:store});
  t.after(()=>server.close());
  for(const action of ['retry','failed']){
    const html=await (await fetch(server.url)).text();
    const ticket=html.match(/boot=([a-f0-9-]{36})/)[1];
    const result=await fetch(server.url+'/hotfix/'+action,{method:'POST',headers:{
      'Content-Type':'application/json',origin:server.url},body:ticket});
    assert.equal(result.status,200);
  }
  assert.equal((await (await fetch(server.url+'/version')).json()).hotfix,0);
  assert.equal(store.status().sequence,1);
});

test('Raw 优先，正常响应及 404 不消耗 API 额度，验签失败和超限不换源',async t=>{
  const calls=[];
  let response;
  const {store,signed}=fixture(temp(t),async(url,options)=>{
    calls.push(url);
    assert.equal(options.redirect,'error');
    return response;
  });
  response=new Response(null,{status:404});
  await store.check();
  response=new Response(signed(1,css));
  const candidate=await store.check();
  assert(candidate.digest);
  response=new Response(signed(2,css).toString().replace('green','black'));
  await assert.rejects(store.check(),/签名|signature/i);
  response=new Response(Buffer.alloc(1024*1024+1));
  await assert.rejects(store.check(),/MiB/);
  response=new Response('x',{headers:{'content-length':1024*1024+1}});
  await assert.rejects(store.check(),/MiB/);
  assert.deepEqual(calls,Array(5).fill('https://raw.githubusercontent.com/gobelieve0905/VidBricks/main/updates/editor/'+base+'.json'));
  assert.equal((await store.activate(candidate.digest)).sequence,1);
});

test('Raw 限流、超时和连接失败时使用仓库 ID 备用地址，仍校验签名',async t=>{
  const calls=[];
  let failure,bytes;
  const {store,signed}=fixture(temp(t),async(url,options)=>{
    calls.push(url);
    assert.equal(options.redirect,'error');
    if(url.startsWith('https://raw.githubusercontent.com/'))return failure();
    assert.equal(url,'https://api.github.com/repositories/1498777289/contents/updates/editor/'+base+'.json');
    assert.equal(options.headers.Accept,'application/vnd.github.raw+json');
    return new Response(bytes);
  });
  let n=0;
  for(failure of [()=>new Response(null,{status:403}),()=>new Response(null,{status:429}),
    ()=>new Response(null,{status:503}),()=>{throw Error('offline')},()=>{throw new DOMException('timeout','TimeoutError')}]){
    bytes=signed(++n,css);
    const candidate=await store.check();
    assert.equal((await store.activate(candidate.digest)).sequence,n);
    assert.equal(calls.length,2*n);
  }
  bytes=signed(n+1,css).toString().replace('green','black');
  await assert.rejects(store.check(),/签名|signature/i);
  assert.equal(store.current().sequence,n);
});

test('两源失败区分限流、拒绝和超时，按本地时间显示重试提示',async t=>{
  let response;
  const {store}=fixture(temp(t),async url=>{
    if(url.includes('raw.githubusercontent'))throw new DOMException('private','TimeoutError');
    return response;
  });
  for(const [status,headers] of [[403,{'x-ratelimit-remaining':'0','x-ratelimit-reset':Math.ceil(Date.now()/1000)+600}],
    [429,{'retry-after':'60'}],[429,{'retry-after':new Date(Date.now()+60000).toUTCString()}]]){
    response=new Response('private',{status,headers});
    await assert.rejects(store.check(),err=>{
      assert.match(err.message,/GitHub Raw.*(超时|Timed out).*GitHub API.*(限流|Rate limited).*\d\d:\d\d:\d\d/);
      assert.doesNotMatch(err.message,/private/);
      return true;
    });
  }
  response=new Response(null,{status:403});
  await assert.rejects(store.check(),/访问被拒绝|Access denied/);
  assert.equal(store.diagnose().check.outcome,'download-failed');
});
