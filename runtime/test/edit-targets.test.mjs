import test from 'node:test';
import assert from 'node:assert/strict';
import {deferDetails,transformContext,requestTransforms} from '../edit-targets.mjs';

const keys=Array.from({length:20},(_,f)=>({f,x:f}));
const assets=keys.map(({f})=>'image/'+f+'.png');
const objects=[{id:'parent',name:'镜头',group:true,keys},
  {id:'a',name:'标题',parent:'parent',assets,keys,content:{asset:assets[0]},protect:['text']},
  {id:'b',name:'副标题',parent:'parent',locked:true},
  ...Array.from({length:256},(_,i)=>({id:'art'+i,name:'装饰'}))];
const payload={instruction:'只把标题向右移动 6 像素，副标题缩放设为 85%',objects,conversation:[],references:[],
  scope:{kind:'all',ids:objects.map(o=>o.id)}};
const operations=[{op:'move',id:'a',value:[6,0]},{op:'scale',id:'b',value:85}];

test('候选补读保留当前路径、目标动画和保护字段，补读范围不扩大',async()=>{
  const original=structuredClone(payload);
  const seen=[];
  const answer=await requestTransforms({},payload,async(ctx,rule,input,validate)=>{
    seen.push(input);
    return validate(seen.length===1?{needsContext:true}:{operations});
  },'',a=>({...a,affected:['a','b']}));
  assert.deepEqual(answer.operations,operations);
  const [first,full]=seen;
  assert.deepEqual(first.objects[0],{id:'parent',name:'镜头',group:true,keyCount:20});
  assert.equal(first.objects[1].assets,undefined);
  assert.equal(first.objects[1].assetCount,20);
  assert.deepEqual(first.objects[1].keys,keys);
  assert.deepEqual(first.objects[1].protect,['text']);
  assert.equal(first.objects[1].content.asset,assets[0]);
  assert.equal(first.objects[2].locked,true);
  assert.deepEqual(full.objects,objects.slice(0,3));
  assert.deepEqual(deferDetails(full).objects[0].keys,keys);
  assert.deepEqual(payload,original);
});

test('不猜测重名、范围、历史、引用、素材替换或不完整指令',()=>{
  for(const overrides of [{conversation:[{}]},{references:[{}]},{attachedFrame:0},{scope:{kind:'selection'}},
    {instruction:payload.instruction+'，同时替换图片'},{objects:[...objects,{id:'c',name:'标题'}]},
    {instruction:'只把装饰向右移动 6 像素，副标题缩放设为 85%'},{instruction:'只把标题向右移动 6 像素，未知对象缩放设为 85%'}]){
    assert.equal(transformContext({...payload,...overrides}),undefined);
  }
});

test('漏改、改错数值、越界、涉及未读对象时退出快速路径',async()=>{
  for(const ops of [operations.slice(0,1),[{...operations[0],value:[7,0]},operations[1]],
    [{...operations[0],id:'parent'},operations[1]],operations]){
    const result=await requestTransforms({},payload,async(ctx,rule,input,validate)=>validate({operations:ops}),'',
      ()=>({affected:['a','b','art1']}));
    assert(!result);
  }
});

test('按四角标签与编号组区分同名子层，缺角或组号冲突时回退',()=>{
  const corners=['左上','右上','左下','右下'].map((p,i)=>({id:'c'+i,name:p+' · 边饰'}));
  const instruction='只调整四角边饰，左上和右上各向下移动 20 像素，左下和右下各向上移动 20 像素，保留所有动画，其他图层不动。';
  const run=(instruction,extra)=>transformContext({...payload,instruction,objects:[...objects,...extra]});
  assert.deepEqual(run(instruction,corners).full.targets,['c0','c1','c2','c3']);
  assert(!run(instruction,corners.slice(1)));
  const group=n=>[{id:n,group:true,name:'L　圆形 '+n},{id:n+'a',parent:n,name:'边框'},{id:n+'b',parent:n,name:'L · 字母'}];
  const text='只把编号 002 圆形的边框不透明度设为 68%，同一个圆形内部的字母 L 向右移动 6 像素。';
  assert.deepEqual(run(text,[...group('001'),...group('002')]).full.targets,['002a','002b']);
  assert(!run(text,[...group('002'),{id:'other',group:true,name:'M　圆形 002'}]));
});

test('仅明确、完整、无保护冲突的多层数值变换可以在本地执行',async()=>{
  const {localTransforms}=await import('../edit-targets.mjs');
  const rows=[{id:'one',name:'钟摆'},{id:'two',name:'表盘',scale:100}];
  const run=(instruction,changes={})=>localTransforms({...payload,instruction,objects:rows,...changes});
  const text='只把钟摆向左移动 15 像素，表盘缩放设为 120%';
  assert.deepEqual(run(text),[{id:'one',op:'move',value:[-15,0]},{id:'two',op:'scale',value:120}]);
  for(const suffix of ['，保持钟摆及其他图层不变','，不要移动表盘组','，参考前三秒','，同时调整动画'])assert(!run(text+suffix));
  for(const changes of [{conversation:[{}]},{references:[{}]},{scope:{kind:'range'}},{attachedFrame:0},
    {objects:[...rows,{id:'other',name:'钟摆'}]},{objects:[{...rows[0],locked:true},rows[1]]}])assert(!run(text,changes));
  assert(!run(text.replace('120','500')));
});

test('模糊程度仍由模型决定，重名与比较指令保留规划',async()=>{
  const {softOpacity}=await import('../edit-targets.mjs');
  const instruction='把标题淡化一些，其他不动。';
  const result=softOpacity({...payload,instruction});
  assert.deepEqual(result.targets,['a']);
  assert.deepEqual(result.objects[1].keys,keys);
  assert.equal(result.objects[0].keyCount,20);
  assert(!softOpacity({...payload,instruction,objects:[...objects,{id:'x',name:'标题'}]}));
  assert(!softOpacity({...payload,instruction:'参考副标题，把标题淡化一些'}));
});
