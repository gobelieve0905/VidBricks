import assert from 'node:assert/strict';
import test from 'node:test';
import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs';
import {mediaContext} from './legacy/media-context.mjs';
import {piTransport} from './legacy/agent-wire.mjs';
import {hash,saveJson} from '../src/files.mjs';
import {shellPath} from '../scripts/render/prepare.mjs';
import registerGeneration from './legacy/generation-tools.mjs';
import registerStudio from './legacy/studio-generation-tools.mjs';
import {fixture} from '../runtime/test/creation-case.mjs';

const raw=Buffer.from('fixed pixels').toString('base64'),mimeType='image/png';
const url=data=>'data:'+mimeType+';base64,'+data;
const pin=(path='work/source.png',data=raw)=>({
  path,args:{source:'stock.mov',frame:12},details:{revision:'source-v1'},
  mimeType,encodedLength:data.length,encodedDigest:hash(data),block:{type:'image',mimeType,data}
});
const formats=[
  {api:'openai-responses',key:'input',text:'input_text',image:data=>({type:'input_image',image_url:url(data)}),
    event:{type:'function_call'},reply:blocks=>({type:'function_call_output',output:blocks})},
  {api:'openai-completions',key:'messages',text:'text',image:data=>({type:'image_url',image_url:{url:url(data)}}),
    event:{role:'assistant',content:'inspect'},reply:blocks=>({role:'user',content:blocks})},
  {api:'anthropic-messages',key:'messages',text:'text',image:data=>({type:'image',source:{type:'base64',media_type:mimeType,data}}),
    event:{role:'assistant',content:[{type:'tool_use'}]},
    reply:blocks=>({role:'user',content:[{type:'tool_result',content:blocks}]})}
];
for(const {api,key,image,event,reply,text} of formats){
  const bytes=api==='anthropic-messages'?raw.length:url(raw).length;
  test(api+' 在历史被释放或完全压缩后保留固定的当前像素与定位标签，不改写原记录',()=>{
    const payload={[key]:[reply([image(raw)]),event,reply([{type:text,text:'ok'}])]};
    const before=structuredClone(payload);
    const restored=mediaContext(payload,0,[pin()],bytes,api);
    assert.deepEqual(payload,before);
    assert.equal(restored.images,1);
    assert.equal(restored.deferred,1);
    assert.equal(restored.bytes,bytes);
    assert.deepEqual(restored.held,['work/source.png']);
    const [{type,text:label},block]=restored.payload[key].at(-1).content;
    assert.equal(type,text);
    assert.match(label,/stock\.mov.*12.*source-v1/);
    assert.deepEqual(block,image(raw));
    const hooks={},media={pins:()=>[pin()]};
    piTransport({on:(event,f)=>{hooks[event]=f;}},media);
    const compact={[key]:[{role:'user',content:'keep working'}]};
    const adapted=hooks.before_provider_request({payload:compact},{model:{api}});
    assert.deepEqual(adapted[key].at(-1).content[1],image(raw));
    assert.deepEqual(media.last,{held:['work/source.png'],omitted:[],images:1,deferred:0,bytes});
    assert.equal(compact[key].length,1);
  });
  test(api+' 最新批次与固定图相同时不重复发送，超过预算的图不触发编码',()=>{
    const payload={[key]:[event,reply([image(raw)])]};
    const lazy={...pin(),get block(){assert.fail('最新图已存在，不应重新编码');}};
    const omitted={...pin('work/large.png','A'.repeat(200)),get block(){assert.fail('超限图片不能编码');}};
    const view=mediaContext(payload,0,[omitted,lazy],0);
    assert.deepEqual(view.held,[lazy.path]);
    assert.deepEqual(view.omitted,[omitted.path]);
    assert.equal(view.images,1);
    assert.equal(view.bytes,bytes);
    assert.deepEqual(view.payload[key].slice(0,-1),payload[key]);
    assert(view.payload[key].at(-1).content.every(b=>b.type===text));
    lazy.path='work/duplicate.png';
    const two=mediaContext({[key]:[]},0,[pin(),lazy],bytes,api);
    assert.equal(two.images,1);
    assert.equal(two.bytes,bytes);
    assert.deepEqual(two.held,['work/source.png','work/duplicate.png']);
    assert.deepEqual(two.omitted,[]);
  });
}

test('不支持的请求格式不改写也不把固定图标为已送达',()=>{
  const original={contents:[]};
  const view=mediaContext(original,0,[pin()]);
  assert.equal(view.payload,original);
  assert.deepEqual(view.held,[]);
  assert.deepEqual(view.omitted,['work/source.png']);
});

const shell=shellPath();
for(const [name,register] of [['Studio',registerStudio],['CLI generation',registerGeneration]]){
  test(name+' 使用实际工作区固定原件、释放及查询发送记录，固定图不冒充新的选帧证据',
    {skip:!shell||!fs.existsSync(shell)},async t=>{
      const root=fs.mkdtempSync(path.join(os.tmpdir(),'vb-pins-'));
      const previous=process.cwd(),channel=process.env.VIDBRICKS_OBSERVE;
      delete process.env.VIDBRICKS_OBSERVE;
      t.after(()=>{
        process.chdir(previous);
        if(channel!==undefined)process.env.VIDBRICKS_OBSERVE=channel;
        fs.rmSync(root,{recursive:true,force:true,maxRetries:3});
      });
      const {doc,id,media,settings}=fixture(root);
      doc.manifest.compositions.push({...doc.manifest.compositions[0],id:'Other'});
      saveJson(path.join(root,'vidbricks-project.json'),doc.manifest);
      if(name==='Studio')saveJson(path.join(root,'.studio.json'),{files:media,id,settings,author:true});
      process.chdir(root);
      const tools=new Map(),hooks={};
      register({registerTool:tool=>tools.set(tool.name,tool),on:(name,handler)=>{hooks[name]=handler;}});
      const call=(name,args)=>tools.get(name).execute(name,args,AbortSignal.timeout(30000));
      const evidence=async()=>JSON.parse((await call('video_task',{section:'evidence'})).content[0].text);
      const request=()=>hooks.before_provider_request({payload:{input:[{role:'user',content:'continue'}]}});
      const file='work/fixed.png';
      const response=await call('video_workspace',{action:'capture',source:'gel-1.svg',frame:0,path:file,pin:true,maxEdge:64});
      const image=response.content.find(b=>b.type==='image');
      assert(image);
      const initial=await evidence();
      assert.equal(request().input.at(-1).content[1].image_url,'data:'+image.mimeType+';base64,'+image.data);
      const after=await evidence();
      assert.deepEqual(after.providerInput.held,[file]);
      assert.deepEqual(after.sources,initial.sources);
      await call('video_workspace',{action:'unpin',path:file});
      assert.equal(request().input.length,1);
      assert.deepEqual((await evidence()).providerInput.held,[]);
      if(name==='CLI generation'){
        await call('video_workspace',{action:'pin',path:file});
        assert.equal(request().input.length,2);
        await call('video_task',{section:'evidence',composition:'Other'});
        assert.equal(request().input.length,1);
        await call('video_task',{composition:id});
        assert.equal(request().input.length,2);
        await call('video_begin',{prompt:'下一条视频'});
        assert.equal(request().input.length,1);
      }
      hooks.session_shutdown?.();
    });
}
