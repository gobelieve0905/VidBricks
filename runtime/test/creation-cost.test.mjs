import {outcome} from './creation-outcome.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {modelUsage} from '../../src/model-usage.mjs';

test('调用边界只统计最终消息，重试、工具和首帧独立计时，不含素材和提示',async()=>{
  let now=1;
  const meter=modelUsage(()=>now);
  const request=meter.wrap(async({onModelEvent:emit})=>{
    const msg={id:'a',role:'assistant',usage:{input:10,output:5,cacheRead:4,cacheWrite:3,cost:{total:.05}}};
    for(const type of ['message_update','message_end','message_end','agent_settled','tool_execution_start'])emit({type,message:msg});
    emit({type:'tool_execution_end',result:{content:[{type:'image'}]}});
  });
  for(let i=0;i<2;i++)await request({prompt:'secret',images:[{data:'secret'}]});
  now=50;meter.observe({phase:'stagePreview',problem:{code:'RULE'}});
  now=101;meter.observe({phase:'stagePreview'});now=150;meter.observe({phase:'stagePreview'});meter.observe({phase:'retry'});
  assert.deepEqual(meter.snapshot(),{calls:2,messages:2,input:20,output:10,cacheRead:8,cacheWrite:6,costUSD:.1,images:4,tools:2,retries:1,previewMs:100,totalMs:149,promptBytes:12});
  await meter.wrap(async()=>null)({prompt:''});
  assert.equal(meter.snapshot().input,null);
  assert.equal(meter.snapshot().costUSD,null);
});

test('无可靠身份的重复终态用量不确定，同量不同 ID 与跨请求重试分别计量',async()=>{
  const usage={input:30,output:10,cost:{total:.01}};
  async function measure(ids,repeat=false){
    const meter=modelUsage();
    const run=meter.wrap(async({onModelEvent})=>{
      for(const id of ids)onModelEvent({type:'message_end',message:{id,usage,role:'assistant'}});
    });
    await run({prompt:''});
    if(repeat){meter.observe({phase:'retry'});await run({prompt:''});}
    return meter.snapshot();
  }
  for(const ids of [[null,null],['',''],['a',undefined],[{},{}]]){
    const m=await measure(ids);
    assert.equal(m.input,null);
    assert.equal(m.output,null);
    assert.equal(m.costUSD,null);
    assert.equal(m.messages,null);
  }
  assert.equal((await measure([undefined])).input,30);
  assert.equal((await measure(['a','a'])).input,30);
  assert.equal((await measure(['a','b'])).input,60);
  assert.equal((await measure(['a'],true)).input,60);
  const responses=modelUsage();
  await responses.wrap(async({onModelEvent})=>{
    for(const responseId of ['resp-1','resp-1','resp-2'])
      onModelEvent({type:'message_end',message:{responseId,usage,role:'assistant'}});
  })({prompt:''});
  assert.equal(responses.snapshot().messages,2);
  assert.equal(responses.snapshot().input,60);
  const cancelled=modelUsage();
  await assert.rejects(cancelled.wrap(async()=>{throw Error('取消');})({prompt:''}),/取消/);
  assert.equal(cancelled.snapshot().input,null);
});

test('重试后合格的候选独立计时，隔离、拦截、误放行和回退不计入合格预览',()=>{
  let time=0;
  const meter=modelUsage(()=>time);
  time=10;meter.observe({phase:'stagePreview'});
  time=12;meter.observe({phase:'retry'});
  time=31;const accepted=outcome('strip','strip',meter.snapshot().totalMs);
  time=39;const end=meter.snapshot();
  assert.deepEqual([end.previewMs,accepted.qualifiedMs,end.totalMs,end.retries,accepted.falseBlocks],[10,31,39,1,0]);
  assert.equal(outcome('allow','block',40).falseBlocks,1);
  assert.equal(outcome('block','block',40).falseBlocks,0);
  assert.equal(outcome('isolate','allow',40).falseAllows,1);
  assert.equal(outcome('isolate','isolate',40).qualifiedMs,null);
  const failed=outcome('strip','unsafe',40,'背景改变后仅可恢复');
  assert.equal(failed.falseAllows,1);
  assert.equal(failed.qualifiedMs,null);
  assert.match(failed.reason,/背景/);
});

test('T10.1 同一用户操作包含渲染和用量，阶段不带工程内容',()=>{
  let now=100;
  const meter=modelUsage(()=>now,'single');
  now+=20;meter.mark('render');
  now+=32;meter.observe({phase:'stagePreview',image:'private'});
  const result=meter.snapshot();
  assert.equal(result.operationId,'single');
  assert.deepEqual(result.stages,[{stage:'render',ms:20},{stage:'stagePreview',ms:52}]);
  assert.equal(result.totalMs,52);
});

test('精修输入可无损恢复共同属性、素材范围、锁与关键帧，局部差异保持显式',async()=>{
  const {compactEditContext}=await import('../edit-context.mjs');
  const objects=Array.from({length:30},(_,i)=>({
    id:'layer-'+i,locked:i===5,protect:['color'],keys:[{f:i,x:i}],
    scale:100,opacity:i===2?80:100,offset:[0,0],shift:0,from:0,to:120,
    assets:['media/long-resource-identifier-'+i%2+'.png','media/alt.png']
  }));
  const payload={objects,scope:{kind:'all',ids:objects.map(n=>n.id)}};
  const copy=structuredClone(payload);
  const input=compactEditContext(payload);
  assert(JSON.stringify(input).length<JSON.stringify(payload).length);
  assert.equal(input.common.opacity,undefined);
  assert.equal(input.assetLists.length,2);
  assert.deepEqual(input.objects.map(({assetList,...row})=>({...input.common,...row,assets:input.assetLists[assetList]})),objects);
  assert.deepEqual(payload,copy);
  payload.scope.ids.reverse();
  assert.equal(compactEditContext(payload),payload);
});

test('生成素材简写保留引用、必用、不同文件名和视觉索引',async()=>{
  const {creationPrompt}=await import('../creation-context.mjs');
  const files=Array.from({length:8},(_,i)=>({path:'images/'+i+'.png',name:i===2?'原图':i+'.png',reference:i===1,required:i===3,...(i===1?{image:1}:{})}));
  const prompt=creationPrompt({brief:'制作视频',id:'demo',files,intent:{strategy:'smart',user:{records:[],prohibited:[]}}},{},[],[]);
  const input=JSON.parse(prompt.split('\n').at(-1));
  assert.match(prompt,/name 为 path 末段/);
  assert.deepEqual(input.files.map(f=>({name:f.path.split('/').at(-1),reference:false,required:false,...f})),files);
});

test('仅明确且唯一的 ID 移动命令走本地，保留对话、歧义和范围保护',async()=>{
  const {exactMove}=await import('../edit-context.mjs');
  const id='scene:title',scene={objects:[{id}]},scope={kind:'all',ids:[id]};
  const body={action:'refine',prompt:'将 scene:title 向右移动20像素'};
  const run=(change={},range=scope,source=scene)=>exactMove({...body,...change},range,source);
  assert.deepEqual(run(),{op:'move',id,value:[20,0]});
  assert.deepEqual(run({prompt:'请把scene:title向上移动 5 px。'}).value,[0,-5]);
  for(const change of [{references:[{}]},{conversation:[{}]},{attachment:{}},{action:'consult'},
    {prompt:body.prompt+'，再改颜色'},{prompt:'将标题向右移动20像素'},{prompt:'将 scene:title 向右移动20%'}])
    assert.equal(run(change),undefined);
  assert.equal(run({},{kind:'selection',ids:['other']}),undefined);
  assert.equal(run({},{...scope,kind:'range'}),undefined);
  assert.equal(run({},scope,{objects:[{id},{id:'other',name:id}]}),undefined);
  assert.equal(run({},scope,{objects:[{id,group:true}]}),undefined);
});

test('相同描述的实例按 ID 独立还原，锁、保护字段和不同关键帧始终可读',async()=>{
  const {compactEditContext}=await import('../edit-context.mjs');
  const objects=Array.from({length:80},(_,i)=>({id:'part-'+i,component:'Shape',family:'item',
    size:[84,84],props:{tint:'#111111'},locked:i===3,protect:['text'],keys:[{f:0,x:i}]}));
  const input=compactEditContext({scope:{ids:objects.map(n=>n.id)},objects});
  assert.equal(input.templates.length,1);
  const parsed=JSON.parse(JSON.stringify(input));
  assert.deepEqual(parsed.objects.map(({template,...row})=>({...parsed.templates[template],...row})),objects);
  assert.equal(parsed.objects[3].locked,true);
  assert.equal(parsed.objects[7].keys[0].x,7);
});

test('短关键帧与重复声明编译结果与逐层完整写法相同',async()=>{
  const {compileScene}=await import('../agent-scene.mjs');
  const config={id:'test',settings:{width:1080,height:1920,fps:30,seconds:59,count:6},files:[],brief:''};
  const shared={kind:'ellipse',size:[80,80],props:{tint:'#cc5577'}};
  const compact={objects:[{...shared,id:'bubble-{i}',repeat:40,pivot:['100+i%8*120','200+floor(i/8)*140'],keys:[{f:0},{f:12,x:80},{f:24}]}]};
  const full={objects:Array.from({length:40},(_,i)=>({...shared,id:'bubble-'+i,pivot:[100+i%8*120,200+Math.floor(i/8)*140],
    keys:[0,12,24].map(f=>({f,x:f===12?80:0,y:0,scale:100,opacity:100,ease:'smooth'}))}))};
  const run=program=>compileScene(program,config).scene;
  const scene=run(compact);
  assert.equal(scene.objects.length,40);
  assert.deepEqual(scene.objects,run(full).objects);
  console.log({fullBytes:Buffer.byteLength(JSON.stringify(full)),shortBytes:Buffer.byteLength(JSON.stringify(compact))});
});

test('缓存按视频内容和采样模式隔离，失败、取消和文件替换不会复用旧图',async t=>{
  const {sampleVideo}=await import('../src/editor/video-samples.mjs');
  let data='a',calls=0;
  t.mock.method(globalThis,'fetch',async()=>Response.json({digest:data.repeat(64)}));
  const controller=new AbortController();
  const run=(reference=false)=>sampleVideo('test.webm',reference,controller.signal,async url=>{
    assert.equal(url,'test.webm');
    return {image:String(++calls),times:[0,1]};
  });
  (await run()).times[0]=5;
  assert.deepEqual(await run(),{image:'1',times:[0,1]});
  assert.equal((await run(true)).image,'2');
  data='b';
  await assert.rejects(sampleVideo('test.webm',false,controller.signal,async()=>{throw Error('failed');}),/failed/);
  assert.equal((await run()).image,'3');
  controller.abort();
  await assert.rejects(run(),{name:'AbortError'});
});

test('多目标歧义、越界、组、对话和相对要求保留完整上下文',async()=>{
  const {editFocus}=await import('../edit-context.mjs');
  const ids='abcdefgh'.split('');
  const scene={objects:ids.map(id=>({id}))};
  const body={action:'refine',prompt:'只把图层 a、b 的缩放改为 80%'};
  const run=(change={},source=scene)=>editFocus({...body,...change},{ids},source);
  assert.deepEqual(run().ids,['a','b']);
  for(const pair of ['a、a','a、missing','a 和 b','a、b、']){
    assert.equal(run({prompt:body.prompt.replace('a、b',pair)}),undefined);
  }
  for(const change of [{conversation:[{}]},{references:[{}]},{attachment:{}},{prompt:body.prompt.replace('80%','当前的一半')}]){
    assert.equal(run(change),undefined);
  }
  assert.equal(run({},{objects:[...scene.objects,{id:'other',name:'a'}]}),undefined);
  scene.objects[0].group=true;
  assert.equal(run(),undefined);
});

test('全片结构只读，补读组递归包含后代、祖先及原始关键帧，排除兄弟层',async()=>{
  const {readEditDetails}=await import('../edit-context.mjs');
  const objects=Array.from({length:300},(_,i)=>({id:'id'+i,name:'层'+i,component:'Art',from:0,to:90,
    parent:i===0?undefined:i<4?'id'+(i-1):'id0',group:i<3,locked:i===2,keys:[{f:0,x:1}],props:{text:'信息'.repeat(100)}}));
  const payload={objects,scope:{kind:'all',ids:objects.map(o=>o.id)},conversation:[],references:[]};
  const original=structuredClone(payload);
  const run=(answer,data=payload,ctx={})=>readEditDetails(ctx,data,async(_,request,input,validate)=>{
    assert.equal(input.objects,undefined);
    assert.equal(input.outline.length,300);
    assert(!JSON.stringify(input).includes('信息'));
    return validate(answer);
  });
  const result=await run({read:['id1']});
  assert.deepEqual(result.objects,objects.slice(0,4));
  assert.deepEqual(result.scope.ids,['id0','id1','id2','id3']);
  assert.deepEqual(payload,original);
  for(const answer of [{read:['id0']},{read:['unknown']},{read:[]},{operations:[]},{needsContext:true,read:['id1']}]){
    assert.equal(await run(answer),undefined);
  }
  for(const changed of [{conversation:[{}]},{references:[{}]},{attachedFrame:0},{scope:{kind:'selection'}}]){
    assert.equal(await readEditDetails({}, {...payload,...changed},()=>assert.fail()),undefined);
  }
  assert.equal(await run({read:['id1']},payload,{updates:['追加']}),undefined);
});

test('重复子层仅折叠相邻、同时间、无关键帧的叶节点，保留独立 ID 和行号',async()=>{
  const {packOutline}=await import('../edit-context.mjs');
  const rows=[];
  for(let j=0;j<24;j++){
    const i=rows.length,id='group:'+j;
    rows.push([i,id,'泡泡',null,'组',0,100,0],
      [i+1,id+':art','球壳',i,'Art',0,j===0?90:100,j===1?2:0],
      [i+2,id+':text','文字',i,'Text',0,100,0]);
  }
  const original=structuredClone(rows);
  const {outline,childrenByType}=packOutline(rows);
  assert.deepEqual(childrenByType,[[[':art','球壳','Art'],[':text','文字','Text']]]);
  assert.deepEqual(outline.slice(0,6),rows.slice(0,6));
  assert.deepEqual(outline.slice(6),rows.filter(r=>r[0]>=6&&r[4]==='组').map(r=>[...r,0]));
  assert.deepEqual(rows,original);
});

test('长轨道按列无损传递，重复表共享索引，精修仍保留逐层差异、保护、帧序及曲线',async()=>{
  const {ask}=await import('../assistant-request.mjs');
  const {compactEditContext,packKeyTracks}=await import('../edit-context.mjs');
  for(const [count,variants] of [[1,1],[64,4],[64,64]]){
    const objects=Array.from({length:count},(_,i)=>({id:'arc-'+i,locked:i===23,protect:['style'],
      keys:Array.from({length:240},(_,f)=>({f,x:f+i%variants,y:f/3,opacity:i?90:75,scale:100,ease:f===3?[.2,.1,.4,.5]:'linear'}))}));
    const payload={scope:{kind:'all',ids:objects.map(o=>o.id)},objects};
    const baseline=JSON.stringify(compactEditContext(payload));
    const initial=structuredClone(payload);
    await ask({signal:new AbortController().signal,invoke:async({prompt})=>{
      const input=JSON.parse(prompt.split('\n').at(-1));
      assert.equal(input.keyTracks.length,variants);
      assert(Buffer.byteLength(prompt)<Buffer.byteLength(baseline)*(variants===4 ? .2 : .8));
      assert.deepEqual(input.objects.map(({keyTrack,keyDefaults,...row})=>{
        const [fields,...frames]=input.keyTracks[keyTrack];
        const keys=frames.map(v=>({...keyDefaults,...Object.fromEntries(fields.map((key,i)=>[key,v[i]]))}));
        return {...row,keys};
      }),objects);
      return '{}';
    }},'',payload);
    assert.deepEqual(payload,initial);
  }
  const irregular={objects:[{keys:Array.from({length:40},(_,f)=>f?{f,x:f}:{f})}]};
  assert.equal(packKeyTracks(irregular,[]),irregular);
});
