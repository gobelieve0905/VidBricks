import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {libraryCache} from '../library-cache.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,sign} from 'node:crypto';
import {onlineLibrary} from '../online-library.mjs';
import {pack,digest} from '../src/resource-package.mjs';
import {templates} from '../src/effects.mjs';

function fixture({delivery='public',effect={...templates[0],program:undefined},badSignature=false,badFile=false}={}){
  const {privateKey,publicKey}=generateKeyPairSync('ed25519');
  const {name,version,duration}=effect;
  const bytes=pack({items:[{name,effect}],media:[]}),sha256=digest(bytes);
  const url='/files/'+sha256+'.vbeffect';
  const item={id:'sample',kind:'motion',delivery,name,version,duration,package:{url,sha256,size:bytes.length}};
  const raw=Buffer.from(JSON.stringify({schema:1,revision:1,items:[item]}));
  const signature=sign(null,raw,privateKey);
  if(badSignature)signature[0]^=1;
  if(badFile)bytes[0]^=1;
  const hits=[];
  const load=async path=>{
    hits.push(path);
    return new Map([['/library/v1/catalog.json',raw],['/library/v1/catalog.sig',signature],[url,bytes]]).get(path);
  };
  const open=(options,source=load)=>{
    const request=onlineLibrary(source,publicKey,options);
    return {list:()=>request({action:'catalog'}),get:()=>request({action:'resolve',id:item.id,catalogRevision:1,contentVersion:version})};
  };
  return {hits,open,sha256,load,...open()};
}
test('只解析已验证目录中的公开资源，重复试用复用内存副本',async()=>{
  const {hits,list,get}=fixture();
  await assert.rejects(get);
  assert.equal(hits.length,0);
  assert.equal((await list()).items.length,1);
  assert.equal((await get()).effect.type,'bounce');
  await get();assert.equal(hits.length,3);
  const privateItem=fixture({delivery:'restricted'});
  assert.deepEqual((await privateItem.list()).items,[]);
  await assert.rejects(privateItem.get);
  assert.equal(privateItem.hits.length,2);
});
test('拒绝无效签名、内容变更和白名单外程序',async()=>{
  await assert.rejects(fixture({badSignature:true}).list,/签名/);
  const broken=fixture({badFile:true});await broken.list();
  await assert.rejects(broken.get,/校验/);
  const program=fixture({effect:templates[0]});await program.list();
  await assert.rejects(program.get,/不支持/);
});

function temp(t){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'vb-library-cache-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  return root;
}
test('签名目录和组件跨实例命中，离线有期限，失效签名和损坏组件不放行',async t=>{
  const store=libraryCache(temp(t)),{open,hits,sha256,load}=fixture();
  const cold=open({store,ttl:60000});
  await Promise.all([cold.list(),cold.list()]);
  await Promise.all([cold.get(),cold.get()]);
  const warm=open({store,ttl:60000});
  await warm.list();await warm.get();
  assert.equal(hits.length,3);
  const offline=async()=>{throw Error('offline');};
  const cached=open({store},offline);
  await cached.list();await cached.get();
  await assert.rejects(open({store,now:()=>Date.now()+8*86400000},offline).list,/offline/);
  await assert.rejects(open({store},p=>p.endsWith('.sig')?Buffer.alloc(64):load(p)).list,/签名/);
  const bytes=store.read(sha256,1048576).bytes;
  bytes[0]^=1;
  store.write(sha256,bytes);
  const bad=open({store},offline);
  await bad.list();
  await assert.rejects(bad.get,/offline/);
  store.write('catalog',Buffer.alloc(256));
  await assert.rejects(open({store,ttl:60000},offline).list,/offline/);
});
test('资源缓存限制大小和数量，保留无关文件，忽略越界路径',t=>{
  const home=temp(t),store=libraryCache(home,{maxFiles:2,maxBytes:12});
  const key=n=>String(n).repeat(64),dir=path.join(home,'public-library-v1');
  store.write('catalog',Buffer.alloc(6));
  fs.writeFileSync(path.join(dir,'mine'),'unchanged');
  for(const n of [1,2,3])store.write(key(n),Buffer.alloc(5));
  assert.equal(fs.readdirSync(dir).length,4);
  store.write('../bad',Buffer.alloc(3));
  store.write(key(4),Buffer.alloc(13));
  assert(!store.read(key(4),20));
  assert(!fs.existsSync(path.join(home,'bad')));
  assert.equal(fs.readFileSync(path.join(dir,'mine'),'utf8'),'unchanged');
});
