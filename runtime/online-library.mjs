import {verify} from 'node:crypto';
import {digest,unpack} from './src/resource-package.mjs';
import {checkEffect} from './src/effects.mjs';

const origin='https://vidbrickslibrary.gobelievehub.top';
const key=`-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEA8EtHbKH6EsZWxHPQRR8x3iXUI93uvDvSanSVvpnk9So=
-----END PUBLIC KEY-----`;

async function download(path,limit,timeout=18000){
  let response;
  try{response=await fetch(origin+path,{redirect:'error',signal:AbortSignal.timeout(timeout)});}
  catch{throw Error('无法连接在线组件库，请检查网络后重试');}
  if(!response.ok)throw Error('组件库暂不可用 · '+response.status);
  const chunks=[];
  let size=0;
  for await(const chunk of response.body){
    size+=chunk.length;
    if(size>limit)throw Error('组件文件过大');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

export function onlineLibrary(load=download,publicKey=key,{store,ttl=0,now=Date.now,timeout}={}){
  let current,pending;
  const cache=new Map();
  function accept(raw,sig,time){
    if(!verify(null,raw,publicKey,sig))throw Error('在线目录签名不匹配，请刷新重试');
    const {schema,revision,items}=JSON.parse(raw);
    if(schema!==1||!Number.isSafeInteger(revision)||revision<(current?.revision??0)||!Array.isArray(items))
      throw Error('在线目录版本不兼容');
    const rows=items.filter(t=>t.delivery==='public'&&['motion','audio'].includes(t.kind)&&
      /^[a-z0-9.-]+$/.test(t.id)&&Number.isFinite(t.duration)&&t.duration>0&&t.duration<=60&&t.package&&
      typeof t.name==='string'&&typeof t.version==='string'&&
      (t.kind!=='audio'||Array.isArray(t.peaks)&&t.peaks.length<=512&&t.peaks.every(Number.isFinite)));
    current={revision,rows,time};
    return {revision,items:rows.map(({id,name,displayName,tags,kind,duration,version,author,license,peaks,package:pkg})=>({id,name:displayName||name,tags,kind,duration,version,author,license,peaks,sha256:pkg.sha256}))};
  }
  let catalog;
  async function refresh(){
    const saved=store?.read('catalog',(2<<20)+64);
    if(saved&&saved.time>(current?.time??0)){
      try{catalog=accept(saved.bytes.subarray(64),saved.bytes.subarray(0,64),saved.time);}catch{}
    }
    const age=()=>now()-(current?.time??0);
    if(catalog&&age()>=0&&age()<ttl)return catalog;
    let pair;
    try{pair=await Promise.all([load('/library/v1/catalog.json',2<<20,timeout),load('/library/v1/catalog.sig',128,timeout)]);}
    catch(error){
      if(store&&catalog&&age()>=0&&age()<7*86400000)return catalog;
      throw error;
    }
    const [raw,sig]=pair;
    catalog=accept(raw,sig,now());
    store?.write('catalog',Buffer.concat([sig,raw]));
    return catalog;
  }
  const pendingFiles=new Map();
  async function packageBytes(url,size,sha256){
    const saved=store?.read(sha256,size)?.bytes;
    if(saved?.length===size&&digest(saved)===sha256)return {bytes:saved,cached:true};
    if(!pendingFiles.has(sha256))pendingFiles.set(sha256,Promise.resolve(load(url,size,timeout)).finally(()=>pendingFiles.delete(sha256)));
    const bytes=await pendingFiles.get(sha256);
    if(bytes.length!==size||digest(bytes)!==sha256)throw Error('组件校验失败');
    return {bytes};
  }
  return async body=>{
    if(body.action==='submit'){
      const response=await fetch(origin+'/api/v1/submissions',{method:'POST',redirect:'error',signal:AbortSignal.timeout(60000),
        headers:{'Content-Type':'application/json'},body:JSON.stringify(body.data)});
      const receipt=await response.json().catch(()=>null);
      if(response.status===429)throw Error('提交过于频繁，请稍后重试');
      if(!response.ok||!receipt?.ticket)throw Error(receipt?.error||'上传失败，请稍后重试');
      return {ticket:receipt.ticket};
    }
    if(body.action==='catalog')return pending??=refresh().finally(()=>{pending=null;});
    const item=current?.rows.find(t=>t.id===body.id&&t.version===body.contentVersion);
    if(body.action!=='resolve'||!item||current.revision!==body.catalogRevision)throw Error('请刷新在线库');
    const {sha256,size,url}=item.package;
    const motion=item.kind==='motion';
    if(!/^[a-f0-9]{64}$/.test(sha256)||url!=='/files/'+sha256+(motion?'.vbeffect':'.vbpack')||
      !Number.isSafeInteger(size)||size<1||size>10*1024*1024)throw Error('无效的组件地址或大小');
    const cacheKey=[current.revision,item.id,item.version,sha256].join(':');
    if(cache.has(cacheKey))return cache.get(cacheKey);
    const {bytes,cached}=await packageBytes(url,size,sha256);
    const {items,media}=unpack(bytes),entry=items[0];
    if(items.length!==1||entry.part||entry.name!==item.name||(motion&&entry.effect?.duration!==item.duration))
      throw Error('不支持的组件内容');
    let result;
    if(motion){
      const effect=entry.effect;
      if(media.length||entry.path||effect.program||!['bounce','pulse','shake','glow','keys'].includes(effect.type))
        throw Error('不支持的动效');
      result={effect:checkEffect(effect)};
    }else{
      if(entry.effect||media.length!==1||entry.path!==media[0].file||!/^Media\/[\w.-]+\.wav$/.test(entry.path))
        throw Error('不支持的音效');
      const wav=Buffer.from(media[0].bytes,'base64');
      if(wav.length>10*1024*1024||wav.toString('ascii',0,4)!=='RIFF'||wav.toString('ascii',8,12)!=='WAVE')
        throw Error('无效的音效');
      result={credit:entry.credit,wav:media[0].bytes,bytes:bytes.toString('base64')};
    }
    if(!cached)store?.write(sha256,bytes);
    if(cache.size>=4)cache.delete(cache.keys().next().value);
    cache.set(cacheKey,result);
    return result;
  };
}
