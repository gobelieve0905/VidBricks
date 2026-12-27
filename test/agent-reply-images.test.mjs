import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import test from 'node:test';
import {PNG} from 'pngjs';
import {replyImages} from '../src/agent-reply-images.mjs';

const home=fs.mkdtempSync(path.join(os.tmpdir(),'vb-answer-'));
process.env.VIDBRICKS_HOME=home;
const {linkAgent}=await import('../src/agent-catalog.mjs');
const {runAgent}=await import('../src/agents.mjs');
const fixture=fileURLToPath(new URL('./native-client-fixture.mjs',import.meta.url));
test.after(()=>fs.rmSync(home,{recursive:true,force:true}));

const images=[[41,12],[12,29]].map(([width,height])=>{
  const png=new PNG({width,height});
  return {type:'image',mimeType:'image/png',data:PNG.sync.write(png).toString('base64')};
});
const expected=images.map(({data,mimeType})=>({data,mimeType}));
test('公开回图按消息替换分块，保留重复出现的原件，私有块不进入答复',()=>{
  const output=replyImages();
  output.add([images[0]],'first');
  output.add([{type:'tool_result',content:images},{...images[0],annotations:{audience:['assistant']}}]);
  output.add(images,'first',true);
  output.add([images[0]],'second');
  assert.deepEqual(output.values(),[...expected,expected[0]]);
  output.add([{type:'text',text:'final'}],'first',true);
  assert.deepEqual(output.values(),[expected[0]]);
});
test('损坏的图片、远端地址和超出内联容量的回复只保留诊断，不影响后面的有效图片',()=>{
  const output=replyImages(images[0].data.length);
  output.add([{type:'image',url:'https://example.invalid/private',savedPath:'/private/other'},
    {...images[0],mimeType:'image/webp'},{type:'image',data:'<svg/>'},...images]);
  assert.deepEqual(output.values(),[{issue:'unavailable'},{issue:'format'},{issue:'format'},expected[0],{issue:'size'}]);
});
test('五种本地协议只交付本轮公开图片，保留答复且不把字节放进进度或普通返回值',async()=>{
  for(const [protocol,extra] of [['acp',[]],['acp',['--v2']],['claude',[]],['codex',[]],['pi',[]]]){
    const id='pictures-'+protocol+extra.length,log=path.join(home,id+'.jsonl');
    const cwd=fs.mkdtempSync(path.join(home,'draft-'));
    fs.writeFileSync(log+'.images',JSON.stringify(images));
    linkAgent({id,protocol,command:process.execPath,args:[fixture,protocol,log,'--reply-images',...extra]});
    const output=replyImages(),events=[];
    const prompt=extra.length?'核对路线':'核对标题图';
    const result=await runAgent({agent:id,cwd,prompt,replyImages:output,report:e=>events.push(e),signal:AbortSignal.timeout(15000)});
    assert.equal(result.answer,extra.length?prompt:'本地响应',id);
    assert.deepEqual(output.values(),expected,id);
    const persisted=fs.readdirSync(cwd,{recursive:true,withFileTypes:true}).filter(row=>row.isFile())
      .map(row=>fs.readFileSync(path.join(row.parentPath,row.name)));
    for(const {data} of images){
      assert(!JSON.stringify([events,result]).includes(data),id);
      assert(!persisted.some(bytes=>bytes.includes(data)||bytes.includes(Buffer.from(data,'base64'))),id);
    }
    assert(!fs.existsSync(path.join(cwd,'public')));
  }
});
