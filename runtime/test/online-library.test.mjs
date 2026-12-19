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
  const request=onlineLibrary(async path=>{
    hits.push(path);
    return new Map([['/library/v1/catalog.json',raw],['/library/v1/catalog.sig',signature],[url,bytes]]).get(path);
  },publicKey);
  return {hits,list:()=>request({action:'catalog'}),get:()=>request({action:'resolve',id:item.id,catalogRevision:1,contentVersion:version})};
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
