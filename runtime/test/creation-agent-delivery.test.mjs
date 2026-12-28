import './offline-environment.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {PNG} from 'pngjs';
import {fixture} from './creation-case.mjs';
import {runAgent} from '../../src/agents.mjs';
import {withAgentTools} from '../../src/agent-task.mjs';
import {createAgentDraft} from '../../src/agent-draft.mjs';
import {chatImageBlocks} from '../agent-turn.mjs';
import {imagePayload} from '../src/editor/chat-images.mjs';
import {fitsUtf8} from '../../src/project-size.mjs';

const images=[{type:'image',mimeType:'image/png',data:PNG.sync.write(new PNG({width:3,height:2})).toString('base64')}];
test('可在临时图片读取时立即停止，重试仍能取得同一原图',async()=>{
  const {promise,resolve}=Promise.withResolvers();
  const rows=[{name:'附图.png',ready:promise}];
  const stop=new AbortController();
  const attempt=imagePayload(rows,stop.signal);
  stop.abort();
  await assert.rejects(attempt,{name:'AbortError'});
  await assert.rejects(imagePayload(rows,stop.signal),{name:'AbortError'});
  resolve({block:images[0]});
  assert.deepEqual(await imagePayload(rows,new AbortController().signal),images);
});
test('临时附图与工程、中文和表情按实际传输字节共用请求上限',()=>{
  for(const text of ['a','工程附图','🌉📐',JSON.stringify({chatImages:images,prompt:'校对「标题」'})]){
    const size=Buffer.byteLength(text);
    assert.equal(fitsUtf8(text,size),true);
    assert.equal(fitsUtf8(text,size-1),false);
    assert.equal(fitsUtf8(text,5*size),true);
  }
});
test('临时附图保留顺序和重复图片，不把文件名或其他属性当作协议内容',()=>{
  const second={...images[0],data:PNG.sync.write(new PNG({width:5,height:8})).toString('base64')};
  const input=[images[0],second,images[0]];
  assert.deepEqual(chatImageBlocks(input.map(row=>({...row,name:'装帧.png',path:'untrusted',type:'text'}))),input);
  for(const invalid of [null,{},[null],[{...images[0],mimeType:'image/webp'}],
    [images[0],{...images[0],data:'YWJj'}],[{...images[0],data:'not base64!'}]]){
    assert.throws(()=>chatImageBlocks(invalid),/图片附件无效/);
  }
});
function peer(t,protocol,flags=[],old=false){
  const cwd=fs.mkdtempSync(path.join(process.env.VIDBRICKS_HOME,'project-'));
  const {doc,id}=fixture(cwd,old);
  const log=path.join(process.env.VIDBRICKS_HOME,path.basename(cwd)+'.jsonl');
  const entry={id:'offline',protocol,identity:'offline',name:'Offline',command:process.execPath,
    prefix:[path.resolve(import.meta.dirname,'../../test/native-client-fixture.mjs'),protocol,log,...flags],nativePath:[]};
  const events=[];
  const options={cwd,signal:t.signal,composition:id,images,report:e=>events.push(e),
    prompt:old?'移动已有图层，保护其他轨道':'查看导览题图，建议字幕布局'};
  const rows=()=>fs.existsSync(log)?fs.readFileSync(log,'utf8').trim().split('\n').map(JSON.parse):[];
  const requests=()=>rows().filter(r=>['session/prompt','turn/start','prompt','user'].includes(r.method));
  return {doc,id,entry,events,options,requests,rows};
}

test('明确缺失或未确认的能力不发正文，不把宿主权限当成客户端权限',async t=>{
  for(const [protocol,requirement,kind,flags] of [
    ['acp',{imageInput:true},'missing'],['acp',{audioInput:true},'missing'],
    ['acp',{mcp:true},'missing'],['acp',{tools:['not_registered']},'missing'],
    ['acp',{workspaceWrite:true},'unknown'],['pi',{imageInput:true},'unknown'],
    ['claude',{cwdVerified:true},'unknown'],['codex',{workspaceWrite:true},'missing'],
    ['codex',{imageInput:true},'missing',['--text-model']],['codex',{imageInput:true},'unknown']
  ]){
    const {entry,options,events,requests}=peer(t,protocol,flags);
    await assert.rejects(runAgent({...options,...flags&&{model:'local'},capabilityRequirements:requirement},entry),error=>{
      assert.match(error.message,/未发送任务/);
      assert.ok(error[kind]?.length,error.message);
      assert.equal(error.delivery.status,'not_sent');
      return true;
    });
    assert.equal(requests().length,0);
    assert.ok(!events.some(e=>e.phase==='promptSent'||e.phase==='request'));
  }
  const {entry,options,requests}=peer(t,'acp',['--v2']);
  for(const data of ['?','A=','A==','ABCD==']){
    await assert.rejects(runAgent({...options,capabilityRequirements:{imageInput:true},images:[{...images[0],data}]},entry),/附件/);
  }
  assert.equal(requests().length,0);
  const codex=peer(t,'codex');
  const readOnly={...codex.options,draftTicket:'readonly',mcpInjection:{status:'bridge-only'},
    capabilityDetails:{tools:['request','video_task','context']}};
  await assert.rejects(runAgent({...readOnly,capabilityRequirements:{tools:['video_task','request']}},codex.entry),/任务队列只读/);
  assert.equal(codex.requests().length,0);
  const allowed=await runAgent({...readOnly,capabilityRequirements:{tools:['context']}},codex.entry);
  assert.equal(allowed.delivery.attachments.original,'unavailable');
  assert.equal(codex.requests().length,1);
  let invoked=0;
  await assert.rejects(runAgent({...options,capabilityRequirements:{imageInput:true},handoff:()=>{invoked++;}},
    {...entry,protocol:'external'}),/未确认/);
  assert.equal(invoked,0);
});

test('可选附件不能内联时，保留原话与工程上下文，任务 CLI 可取同一份原图',async t=>{
  for(const old of [false,true]){
    const {doc,id,entry,options,requests,rows,events}=peer(t,'acp',['--read-attachments'],old);
    const draft=await createAgentDraft({root:options.cwd,id,doc,prompt:options.prompt,signal:t.signal,
      readOnly:!old,scope:old?{kind:'selection',ids:['launch']}:{kind:'all'}});
    t.after(()=>draft.close());
    const result=await withAgentTools({...options,capabilityRequirements:{tools:['request'],codeVideoRuntime:'vidbricks-task-v1'}},draft,entry);
    assert.equal(result.answer,'附件已取回');
    assert.equal(requests().length,1);
    const blocks=requests()[0].params.prompt;
    assert.deepEqual(blocks.map(b=>b.type),['text']);
    assert.equal(blocks[0].text.split('\n')[0],options.prompt);
    assert.doesNotMatch(blocks[0].text,/默认 Skill/);
    assert.match(blocks[0].text,/VidBricks 工程资源视图/);
    assert.match(blocks[0].text,/request 工具取回原附件/);
    assert.deepEqual(rows().find(r=>r.originals).originals,images.map(b=>b.data));
    assert.equal(result.delivery.attachments.inline,0);
    assert.equal(result.delivery.status,'acknowledged');
    assert.ok(events.some(e=>e.phase==='toolFinished'&&e.tool==='request'&&e.images===1));
    assert.ok(!JSON.stringify(events).includes(images[0].data));
    assert.equal(draft.snapshot().next,undefined);
  }
});

test('已协商图片输入的客户端原样内联，未打开任务通道时不承诺可取回',async t=>{
  for(const [protocol,flags] of [['acp',['--v2']],['codex',[]]]){
    const {entry,options,requests}=peer(t,protocol,flags);
    const result=await runAgent({...options,...protocol==='codex'&&{model:'local'},capabilityRequirements:{imageInput:true}},entry);
    const [{params}]=requests();
    const [message,image]=params.prompt??params.input;
    assert.equal(message.text,options.prompt);
    assert.equal(image.data??image.url.split(',')[1],images[0].data);
    assert.equal(result.delivery.attachments.inline,1);
  }
  for(const protocol of ['pi','claude']){
    const {entry,options,requests}=peer(t,protocol,['--capture-input','--image-model']);
    const result=await runAgent({...options,capabilityRequirements:{imageInput:true}},entry);
    const [{params}]=requests();
    const isPi=protocol==='pi';
    assert.equal(isPi?params.message:params.message.content[0].text,options.prompt);
    assert.equal(isPi?params.images[0].data:params.message.content[1].source.data,images[0].data);
    assert.equal(result.delivery.attachments.inline,1);
    assert.equal(result.delivery.status,'acknowledged');
  }
  const codex=peer(t,'codex');
  const unlisted=await runAgent(codex.options,codex.entry);
  assert.equal(unlisted.delivery.attachments.imageInput,null);
  assert.equal(codex.requests()[0].params.input[1].url.split(',')[1],images[0].data);
  const {entry,options,requests}=peer(t,'pi');
  const result=await runAgent(options,entry);
  assert.equal(requests().length,1);
  assert.equal(result.delivery.attachments.original,'unavailable');
  assert.equal(result.delivery.attachments.imageInput,null);
});

test('写出后断开和客户端明确拒绝分开记录，不自动重试或误报未发送',async t=>{
  for(const [flag,status] of [['--disconnect-prompt','receipt_unknown'],['--reject-prompt','execution_failed']]){
    const {entry,options,requests,events}=peer(t,'acp',[flag]);
    await assert.rejects(runAgent(options,entry),error=>{
      assert.doesNotMatch(error.message,/未发送/);
      assert.equal(error.delivery.status,status);
      return true;
    });
    assert.equal(requests().length,1);
    const states=events.filter(e=>e.phase==='promptDelivery').map(e=>e.delivery.status);
    assert.equal(states[0],'sent');
    assert.equal(states.at(-1),status);
  }
});
