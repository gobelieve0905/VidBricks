import test from 'node:test';
import assert from 'node:assert/strict';
import {createRenderTransport} from '../scripts/render/browser.mjs';
import {
  classifyDecompositionElement,
  createDecompositionManifest,
  decompositionDelivery,
} from '../src/decomposition.mjs';

test('默认渲染传输使用 memory-pipe，页面请求在内存中完成', async()=>{
  const requests=new Map();
  const page={
    async evaluateOnNewDocument(){},
    async setRequestInterception(value){assert.equal(value,true);},
    on(event,handler){requests.set(event,handler);},
    off(event,handler){if(requests.get(event)===handler)requests.delete(event);},
  };
  const transport=await createRenderTransport({
    script:'window.seekFrame=()=>{}',
    job:{scene:{width:320,height:180}},
    assets:new Map([['/asset.bin',['application/octet-stream',Buffer.from('asset')]]]),
    receive:async(req,res)=>{
      let data=Buffer.alloc(0);
      for await(const chunk of req)data=Buffer.concat([data,chunk]);
      res.writeHead(201,{'content-type':'application/octet-stream'});
      res.end(data);
    },
  });
  assert.equal(transport.kind,'memory-pipe');
  assert.equal(transport.url,'https://vidbricks.invalid/');
  await transport.attach(page);
  const handler=requests.get('request');
  assert.equal(typeof handler,'function');
  const responses=[];
  const get=async pathname=>handler({
    url:()=>new URL(pathname,transport.url).href,method:()=> 'GET',headers:()=>({}),postData:()=>undefined,
    respond:async result=>responses.push(result),abort:async()=>{throw Error('unexpected abort');},
  });
  await get('/input.json');
  assert.equal(responses.at(-1).status,200);
  assert.match(Buffer.from(responses.at(-1).body).toString(),/scene/);
  const posted=Buffer.from('memory payload').toString('base64');
  await handler({
    url:()=>new URL('0',transport.url).href,method:()=> 'POST',headers:()=>({'x-vb-memory-base64':'1'}),postData:()=>posted,
    respond:async result=>responses.push(result),abort:async()=>{throw Error('unexpected abort');},
  });
  assert.equal(responses.at(-1).status,201);
  assert.equal(Buffer.from(responses.at(-1).body).toString(),'memory payload');
  transport.stop();
  assert.equal(requests.size,0);
});

test('拆解清单区分可导入基底、待验证元素和保真状态',()=>{
  const source=classifyDecompositionElement({representation:'source-backed',editability:'not-editable'});
  assert.equal(source.editability,'not-editable');
  assert.throws(()=>classifyDecompositionElement({representation:'source-backed',editability:'verified'}),/source-backed/);
  const manifest=createDecompositionManifest({source:'public/Media/input.mp4',width:1920,height:1080,fps:30,duration:2,
    mode:'hybrid',status:'pending',elements:[{id:'source-video',component:'Video',...source}],
    issues:[{code:'DECOMPOSITION_PENDING'}]});
  assert.equal(manifest.status,'pending');
  assert.equal(manifest.fidelity.status,'unverified');
  assert.equal(manifest.editability.status,'unverified');
  assert.throws(()=>createDecompositionManifest({source:'x.mp4',width:1,height:1,fps:1,duration:1,layerLevel:'L4'}),/拆解层级/);
  assert.deepEqual(decompositionDelivery(manifest),{
    importable:true,editable:false,fidelity:false,counts:{elements:1,editable:0,pending:1},status:'pending'
  });
});
