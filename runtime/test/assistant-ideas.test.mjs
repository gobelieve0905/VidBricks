import assert from 'node:assert/strict';
import test from 'node:test';
import path from 'node:path';
import {prepare} from '../host.mjs';
import {assistant} from '../../test/legacy/runtime/assistant.mjs';
import {quickIdeas} from '../src/editor/assistant-ideas.mjs';

const directory=path.resolve(import.meta.dirname,'../../starter');
const state=await prepare({directory});
const {manifest,values,scene:{id}}=state.job;
const doc={manifest,values:{...values,positions:{'scene:title':[5,9]}}};
const body={action:'suggest',id,frame:26,doc,scope:{kind:'selection',ids:['scene:title']}};
const ctx={directory,state,signal:new AbortController().signal};

test('选区建议只提供选区中的当前草稿，不带会话和其他图层，不写回草稿',async()=>{
  const original=structuredClone(doc);
  const result=await assistant({...ctx,invoke:async({prompt})=>{
    const data=JSON.parse(prompt.split('\n').at(-1));
    assert.equal(data.frame,26);
    assert.equal(data.conversation,undefined);
    assert.deepEqual(data.objects.map(n=>n.id),['scene:title']);
    assert.deepEqual(data.objects[0].offset,[5,9]);
    return JSON.stringify({suggestions:[' 标题上移 5 像素 ','标题上移 5 像素']});
  }},body);
  assert.deepEqual(result,{suggestions:['标题上移 5 像素']});
  assert.deepEqual(doc,original);
});
test('选区建议拒绝空选区、全片请求和非文本响应',async()=>{
  let calls=0;
  const context={...ctx,invoke:async()=>{calls++;return '{"suggestions":[{"op":"move"}]}';}};
  await assert.rejects(assistant(context,{...body,scope:{kind:'selection',ids:[]}}),/选择/);
  await assert.rejects(assistant(context,{...body,scope:{kind:'all'}}),/选择/);
  assert.equal(calls,0);
  await assert.rejects(assistant(context,body),/建议/);
  assert.equal(calls,1,'无效结果不能自动发起下一轮');
});
test('本地快捷操作区分音轨、锁定、文字和属性保护',()=>{
  const title={content:{text:'标题'}};
  assert.deepEqual(quickIdeas([{audio:true}]).map(([k])=>k),['降低音量']);
  assert.deepEqual(quickIdeas([{...title,disabled:true}]),[]);
  assert.equal(quickIdeas([title])[0][0],'精简文案');
  assert.deepEqual(quickIdeas([{...title,protect:['text','animation']}]),[]);
});

import {taskIdeas} from '../src/editor/assistant-ideas.mjs';
import {intent,messageAction,shotScope} from '../src/editor/intent.mjs';
test('T9.3 建议随选区、素材和母版变化，使用同一意图和范围解析',()=>{
  const dict=(rows,context)=>Object.fromEntries(taskIdeas(rows,context));
  const master=dict([],{files:1});
  assert.equal(intent(master['从素材起稿']),'generate');
  assert.equal(intent(master['检查作品']),'consult');
  assert.ok(!dict([],{master:false})['新建广告']);
  assert.ok(!dict([],{})['从素材起稿']);
  const audio=dict([{audio:true}],{shot:2});
  assert.equal(messageAction(audio['AI 建议'],{selected:true}),'consult');
  assert.ok(!audio['替换素材']&&audio['降低音量']);
  assert.deepEqual(shotScope(audio['限时修改'],[{from:0,to:20},{from:20,to:45}]),{kind:'range',from:20,to:45});
  assert.equal(intent(audio['限时修改'],{selected:true}),'refine');
  assert.ok(dict([{content:{asset:{}}}],{})['替换素材']);
  assert.ok(dict([{audio:true},{content:{text:'一'}}],{})['保留选区']);
});

import {requestScope} from '../src/creation-impact.mjs';
test('T9.4 一次融合与长期规则的影响不同，查看不写回',()=>{
  const scene={objects:['a','b','c','d','e','out'].map(id=>({id})),timing:{events:[{base:30,id:'merge',sources:['a','b','c','d','e'],result:'out'}]}};
  const before=structuredClone(scene);
  assert.equal(requestScope(scene,{prompt:'这次改四球'}).kind,'operation');
  assert.deepEqual(requestScope(scene,{prompt:'从第2关起每次四个同色球融合'}),{kind:'rule',level:2,count:4,sameTeam:true});
  assert.deepEqual(scene,before);
});

import {briefRows,reviewBrief} from '../src/editor/assistant-ideas.mjs';
import {adCases} from './ad-cases.mjs';
test('分项索引对应原话，保护数字、坐标、代码、嵌套引语、转义符和引用',()=>{
  const groups=[
    [' 🎬 坐标 (180, 90)，标题《河流，山川》 ；\n  保留 1,250.5 米  ',['🎬 坐标 (180, 90)','标题《河流，山川》','保留 1,250.5 米']],
    ['Don\'t rotate; display "she said \\"go, now\\""; keep 1,5 s',["Don't rotate",'display "she said \\"go, now\\""','keep 1,5 s']],
    ['在 @【素材 · 树(春，晨】 下加字（用「北，南」）；保留 [a, {k: 3, v: 2}]',['在 @【素材 · 树(春，晨】 下加字（用「北，南」）','保留 [a, {k: 3, v: 2}]']],
    ['注释；```js\nconst a = `x,y`;\n```\n保留空行',['注释','```js\nconst a = `x,y`;\n```','保留空行']],
    ['未写完 (a, b；c',['未写完 (a, b；c']],
    ["写 ‘we’re close, now’；位置 [0,1]",["写 ‘we’re close, now’","位置 [0,1]"]],
    ["It's a map; say 'don't worry, go ahead'; end",["It's a map","say 'don't worry, go ahead'","end"]],
    ['\n， ;\n',[]]
  ];
  for(const [text,expected] of groups){
    const rows=briefRows(text);
    assert.deepEqual(rows.map(row=>row.value),expected);
    assert.deepEqual(rows.map(row=>text.slice(row.start,row.end)),expected);
  }
});

test('分项保留原话和标号，不从否定、引语、问句或同名对象推断修改意图',()=>{
  for(const spec of adCases){
    const rows=briefRows(spec.revision+'；保持'+spec.keep+'；最后停一下');
    assert.equal(rows.at(-1).value,'最后停一下');
    assert.deepEqual(rows.map(row=>row.number),rows.map((_,i)=>i+1));
    assert.ok(rows.every(row=>!('kind' in row)));
  }
  const rows=briefRows('改标题为“清新，夏天”；不要保留旧价格；Keep the line “Is this a change?”');
  assert.deepEqual(rows.map(r=>r.number),[1,2,3]);
  const review=reviewBrief(rows,[],()=>assert.fail('无明确引用，无需重复比较整份工程'));
  assert.ok(review.every(row=>!('state' in row)&&!row.actual.length));
});

test('逐项核对只按实际引用的图层和组件实例列出变更，不猜字段、立场或省略后续修改',()=>{
  const layer='@【图层 · 说明】',part='@【组件 · 节拍，标记】';
  const refs=[{type:'layer',token:layer,id:'caption',referenceOnly:true},
    {type:'component',token:part,ids:['pulse','tick']},{type:'asset',token:'@【素材 · 样本】',id:'other'}];
  const rows=briefRows('保留标题 '+layer+' 的动效？；'+part+' and '+layer+'；说明；@【素材 · 样本】');
  const changes=['other','pulse','tick',...Array(10).fill('caption')].map((layer,i)=>
    ({layer,name:'说明',path:['keys',i,'opacity'],from:0,to:90}));
  let reads=0;
  const result=reviewBrief(rows,refs,()=>{reads++;return changes;});
  assert.equal(reads,1);
  assert.deepEqual(result.map(r=>r.actual.length),[10,12,0,0]);
  assert.deepEqual(result[0].actual.at(-1),changes.at(-1));
  assert.ok(result.every(row=>!('state' in row)));
  assert.deepEqual(reviewBrief(rows,refs,()=>[]).map(r=>r.actual.length),[0,0,0,0]);
});

test('明确移动绕过模型但保留锁定校验、实际前后画面和草稿隔离',async t=>{
  const fs=await import('node:fs');
  const os=await import('node:os');
  const {editLayers}=await import('../../src/layers.mjs');
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'vb-local-edit-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  fs.cpSync(directory,root,{recursive:true,filter:source=>path.basename(source)!=='.vidbricks'});
  const request={...body,action:'refine',prompt:'将 scene:title 向右移动20像素'};
  const context={...ctx,directory:root,invoke:async()=>assert.fail('不应调用模型')};
  const original=structuredClone(doc);
  const result=await assistant(context,request);
  assert.deepEqual(result.operations,[{op:'move',id:'scene:title',value:[20,0]}]);
  assert.notEqual(result.compare[0].src,result.compare[1].src);
  const locked=editLayers(manifest.compositions[0],doc.values,{'scene:title':{locked:true}});
  const rejected=await assistant(context,{...request,doc:{manifest,values:locked}});
  assert.equal(rejected.next,undefined);
  assert.match(rejected.conflicts.join(),/锁定/);
  assert.deepEqual(doc,original);
});

test('明确目标按组和时间读取，补读只扩展上下文，禁止越界修改',async t=>{
  const fs=await import('node:fs'),os=await import('node:os');
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'vb-focus-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  fs.cpSync(directory,root,{recursive:true,filter:source=>path.basename(source)!=='.vidbricks'});
  const seen=[];
  const request={...body,action:'refine',scope:{kind:'range',from:8,to:48},prompt:'只把图层 cards:a 的不透明度改为 72%，其他图层保持不变。'};
  const run=answer=>assistant({...ctx,directory:root,invoke:async({prompt})=>{
    const data=JSON.parse(prompt.split('\n').find(line=>line.startsWith('{"instruction"')));
    assert.equal(data.scope.from,8);assert.equal(data.scope.to,48);
    seen.push(data.objects.map(n=>n.id));
    return JSON.stringify(seen.length===1?{needsContext:true}:answer);
  }},request);
  await run({reason:'保留当前草稿'});
  assert.deepEqual(seen[0].sort(),['cards:a','cards:a:disc','cards:a:tile']);
  assert(seen[1].includes('scene:title'));
  seen.length=0;
  await assert.rejects(run({operations:[{op:'move',id:'scene:title',value:[5,0]}]}),/仅修改指定/);
});

test('多目标补读后仍拒绝漏改、越界，合法操作产生独立图层预览',async t=>{
  const fs=await import('node:fs'),os=await import('node:os');
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'vb-pair-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  fs.cpSync(directory,root,{recursive:true,filter:source=>path.basename(source)!=='.vidbricks'});
  const ids=['cards:a:disc','cards:a:tile'];
  const request={...body,action:'refine',scope:{kind:'all'},prompt:'只把图层 '+ids.join('、')+' 的不透明度改为 72%，其他图层保持不变。'};
  const run=operations=>{
    let reads=0;
    return assistant({...ctx,directory:root,invoke:async({prompt})=>{
      const input=JSON.parse(prompt.split('\n').find(s=>s.startsWith('{"instruction"')));
      if(!reads++){
        assert.deepEqual(input.objects.map(n=>n.id).sort(),ids);
        return '{"needsContext":true}';
      }
      assert(input.objects.length>ids.length);
      return JSON.stringify({operations});
    }},request);
  };
  const ops=ids.map(id=>({id,op:'layer',value:{opacity:72}}));
  await assert.rejects(run(ops.slice(1)),/仅修改指定/);
  await assert.rejects(run([...ops,{...ops[0],id:'scene:title'}]),/仅修改指定/);
  const result=await run(ops);
  assert.deepEqual(result.operations,ops);
  assert.notEqual(result.compare[0].src,result.compare[1].src);
});
