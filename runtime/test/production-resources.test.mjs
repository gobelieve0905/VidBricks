import './offline-environment.mjs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createAgentDraft,promptContext,referencePacket,referencePrompt} from '../../src/agent-draft.mjs';
import {referenceMessages} from '../../src/agent-reference.mjs';
import {withAgentTools} from '../../src/agent-task.mjs';
import {fixture} from './creation-case.mjs';
import {templates} from '../src/effects.mjs';
import {wave} from '../../scripts/render/pcm.mjs';
import {reusePolicy} from '../resource-plan.mjs';
import {resourceQuery} from '../../src/resource-query.mjs';
import {inCopy} from '../trial.mjs';
import {prepare} from '../host.mjs';
import {mixAudio} from '../audio.mjs';
import {stageSounds} from '../staged-sound.mjs';
import {persistAssets} from '../version-restore.mjs';
import {saveProject} from '../src/project.mjs';
import {editProject} from '../src/edit.mjs';

const credit={author:'Fixture',license:'CC0-1.0',version:'1'};
const fx={...templates[0],program:undefined,name:'弹跳',duration:.6};
const tone=wave(Float32Array.from({length:4800},(_,i)=>9000*Math.sin(i*.29)*(1-i/4800)));
const catalog=[{...credit,kind:'motion',id:'enter',name:'弹跳',duration:.6},
  {...credit,kind:'motion',id:'pulse',name:'呼吸',duration:1.2},
  {...credit,kind:'audio',id:'click',name:'点击',duration:.1}];
function mock(hits){
  return async args=>{
    hits.push(args);
    if(args.action==='catalog')return {revision:42,items:catalog};
    assert.equal(args.catalogRevision,42);
    if(args.id==='pulse')return {effect:{...fx,type:'pulse',name:'呼吸',duration:1.2,strength:1.45}};
    return args.id==='enter'?{effect:fx}:{credit,wav:tone.toString('base64')};
  };
}
async function project(t,prompt,scope,source){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'vb-studio-resource-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const {id,doc}=fixture(root,false);
  const hits=[];
  const draft=await createAgentDraft({root,id,doc:source??doc,prompt,scope,frame:0,signal:t.signal,library:mock(hits),autoSound:false});
  t.after(()=>draft.close());
  const call=async(name,args)=>JSON.parse((await draft.execute(name,args)).content[0].text);
  return {call,write:m=>call('video_write',{path:'scene.json',content:JSON.stringify(m)}),draft,hits,root,id};
}

// Decode from wire data alone. No access to the original rows or to the
// host's comparison logic is needed to recover layer or media permissions.
function expand({selectedLayerTable,mediaBindingTable,...context},request=''){
  if(selectedLayerTable){
    const {columns,common,copyIdTo,rows,idsFrom}=selectedLayerTable;
    const list=idsFrom?context[idsFrom].map(id=>({id})):rows;
    context.selectedLayers=list.map(values=>{
      const fields=columns?Object.fromEntries(columns.map((name,i)=>[name,values[i]])):values;
      const layer={...common,...fields};
      for(const key of copyIdTo??[])layer[key]=layer.id;
      return layer;
    });
  }
  if(mediaBindingTable)context.mediaBindings=mediaBindingTable.rows.map(row=>({...mediaBindingTable.common,...row}));
  if(context.mediaBindings)context.mediaBindings=context.mediaBindings.map(({quoteInRequestUtf16:span,...row})=>
    span?{...row,quote:request.slice(...span)}:row);
  return context;
}
test('离线只搜索本地，创作方式与分媒体授权独立',async()=>{
  const hits=[];
  for(const brief of ['仅限离线，复用项目音效','请勿联网','禁止使用在线库','只用工程素材','offline']){
    const r=await resourceQuery('.',{},{queries:[{kind:'audio',query:'点击'}]},{files:[{kind:'audio',path:'click.wav',name:'点击'}],brief,library:mock(hits)});
    assert.equal(r.results[0][0].from,'project');assert(r.restrictions.length);
  }
  assert.deepEqual(hits,[]);
  assert(reusePolicy('从零创作，优先使用在线库','motion').public);
  assert(!reusePolicy('画面原创，音效使用在线库','motion').public);
  assert(reusePolicy('画面原创，音效使用在线库','audio').public);
});
for(const [kind,title] of [['text','音乐节开场'],['rectangle','软件进度提示']]){
  test(title+'通过生产工具试绘选定动效，离线再编辑并保留原始关键帧',async t=>{
    const {call,write,draft,root,id,hits}=await project(t,'从零创作，使用在线库');
    const query={kind:'motion',target:'focus',query:'弹跳',duration:.6,strength:.8,frame:0};
    const candidate=(await call('video_resources',{queries:[query]})).results[0][0];
    const row={id:'focus',kind,...kind==='text'?{text:title}:{color:'#3399ee'},size:[180,64],
      pivot:[320,180],keys:[{f:0},{f:40,x:30}]};
    const program={objects:[row],resourcePlan:[{...query,candidate}]};
    const receipt=await write(program);
    assert.equal(receipt.resourceTrials[0].id,'enter',JSON.stringify(receipt));
    const doc=draft.snapshot().next;
    const layer=doc.manifest.compositions[0].objects[0];
    assert.equal(layer.effects[0].strength,.8);assert.equal(layer.keys.length,2);
    assert.equal(doc.manifest.resources.portable[0].effect.originCredit.id,'enter');
    await inCopy(root,doc,directory=>prepare({directory,id}));
    const before=hits.length;
    await call('video_patch',{patches:[{id:row.id,changes:{name:'微调'}}]});
    assert.equal(hits.length,before);
    assert.equal(draft.snapshot().next.manifest.compositions[0].objects[0].effects[0].strength,.8);
    candidate.catalogRevision--;
    const stale=await write(program);
    assert.match(stale.resourceTrials[0].reason,/版本/);
    assert(!draft.snapshot().next.manifest.compositions[0].objects[0].effects);
  });
}
test('工程内检索到的短音效经过混音试听，暂存到候选，不写原件',async t=>{
  const {write,draft,root,id}=await project(t,'画面原创，音效使用在线库');
  const program={objects:[{id:'shape',kind:'ellipse',size:[64,64]},
    {id:'cue',kind:'audio',from:6,to:25,sound:{kind:'sfx',seconds:.5,tracks:[{wave:'sine',notes:[[0,.4,69,.6]]}]}}],
    resourcePlan:[{kind:'audio',target:'cue',query:'点击'}]};
  const result=await write(program);
  assert.equal(result.resourceTrials[0].id,'click',JSON.stringify(result));
  const {next,plan}=draft.snapshot();
  assert.equal(plan.sounds.size,1);
  const [file,bytes]=[...plan.sounds][0];
  assert(bytes.includes(Buffer.from('Fixture')));
  assert(!fs.existsSync(path.join(root,'public',file)));
  await inCopy(root,next,directory=>prepare({directory,id}),[],plan.sources,plan.sounds);
  await draft.execute('video_patch',{patches:[{id:'shape',changes:{name:'图标'}}]});
  assert.deepEqual(draft.snapshot().plan.sounds.get(file),bytes);
  const source=await prepare({directory:root,id});
  stageSounds(root,next,plan.sounds);
  persistAssets(root,next.manifest,next.values,()=>saveProject(root,source.registry,{...next,revision:source.job.revision,expected:source.job.manifest}));
  const saved=await prepare({directory:root,id});
  assert.deepEqual(fs.readFileSync(path.join(root,'public',file)),bytes);
  const local=await resourceQuery(root,saved.job.manifest,{queries:[{kind:'audio',query:'点击'}]},{brief:'仅限离线'});
  assert.equal(local.results[0][0].id,file);
  assert((await mixAudio(saved)).some(sample=>Math.abs(sample)>80));
  const {values}=editProject(saved.registry,saved.job.manifest,saved.job.values,id,6,
    [{op:'layer',id:'cue',value:{opacity:0}}]);
  assert(!(await mixAudio({...saved,job:{...saved.job,values}})).some(Boolean));
});
test('选区无损传输、默认差量、显式完整读取与越界保护',async t=>{
  const a=await project(t,'产品目录');
  const objects=Array.from({length:117},(_,i)=>({kind:'rectangle',id:'row'+i,pivot:[20+i,40],size:[12,12]}));
  await a.write({objects:[{id:'label',kind:'text',text:'价格'},...objects]});
  const scope={kind:'selection',ids:objects.map(r=>r.id)};
  const {call,draft,write,hits}=await project(t,'选中对象统一移动',scope,a.draft.snapshot().next);
  const compressed=promptContext(draft.context),{selectedLayerTable:table}=compressed;
  assert.equal(table.idsFrom,'selection');
  assert.deepEqual(expand(compressed),draft.context);
  assert(JSON.stringify(table).length<JSON.stringify(draft.context.selectedLayers).length);
  for(const size of [1,51]){
    const sample={...draft.context,selectedLayers:draft.context.selectedLayers.slice(0,size)};
    const encoded=promptContext(sample);
    if(size===1)assert.deepEqual(encoded,sample);
    else{
      assert(!encoded.selectedLayerTable.idsFrom);
      assert.deepEqual(expand(encoded),sample);
    }
  }
  const first=await call('studio_layers',{});
  assert.equal(first.total,117);assert.equal(first.next,50);
  const ids=first.rows.map(row=>row.id);
  for(let offset=first.next;offset!=null;){
    const page=await call('studio_layers',{offset});
    ids.push(...page.rows.map(row=>row.id));
    offset=page.next;
  }
  const all=await call('studio_layers',{selectedOnly:false});
  assert.equal(all.rows.length,118);
  assert.deepEqual(ids,all.rows.map(row=>row.id).filter(id=>scope.ids.includes(id)));
  assert.equal(new Set(ids).size,117);
  const args={revision:first.revision,operations:[{op:'move',id:'row2',value:[8,0]}]};
  const delta=await call('studio_preview',args);
  assert.equal(delta.rows.length,1);assert.equal(delta.total,118);
  assert.equal((await call('studio_preview',{...args,changesOnly:false})).rows.length,118);
  await assert.rejects(write({objects}),/范围/);
  await assert.rejects(write({objects,resourcePlan:[{kind:'motion',target:'row5',query:'弹跳'}]}),/范围/);
  assert.deepEqual(hits,[]);
});

test('任务中途要求离线后，禁用检索和下载，必用失败不发布替代候选',async t=>{
  const {draft,call,write,hits}=await project(t,'可使用在线库动效');
  const query={kind:'motion',target:'badge',query:'弹跳'};
  const candidate=(await call('video_resources',{queries:[query]})).results[0][0];
  const program={objects:[{id:'badge',kind:'ellipse',size:[48,48]}],resourcePlan:[{...query,candidate}]};
  draft.revise('后续只能离线');
  const count=hits.length;
  assert(!(await call('video_resources',{queries:[query]})).results[0].length);
  const result=await write(program);
  assert.match(result.resourceTrials[0].reason,/离线/);
  const before=draft.snapshot().next;
  program.resourcePlan[0].required=true;
  await assert.rejects(write(program),/必用资源未采用.*离线/);
  assert.deepEqual(draft.snapshot().next,before);
  assert.equal(hits.length,count);
});

test('自动试用按动效的实际缩放范围筛选，不改动选定的强度',async t=>{
  const {write,draft}=await project(t,'服务状态灯做呼吸动画，可用公开动效');
  const request={kind:'motion',target:'light',query:'呼吸'};
  const program={objects:[{kind:'ellipse',id:'light',size:[90,90],pivot:[160,120]}],resourcePlan:[request]};
  const receipt=await write(program);
  assert(!receipt.pending,receipt.pending);
  const [trial]=receipt.resourceTrials;
  assert.equal(trial.id,'pulse',trial.reason);
  assert.equal(draft.snapshot().next.manifest.compositions[0].objects[0].effects[0].strength,1.45);
  request.strength=6;
  const rejected=await write(program);
  assert.equal(rejected.resourceTrials[0].from,'original');
  assert.match(rejected.pending,/需求包含动作/);
  assert(!draft.snapshot().next.manifest.compositions[0].objects[0].effects);
});

test('字幕和配音引用可从实际协议输入还原，锁定、顺序、引语和不同用途不丢失',async t=>{
  const {root,id}=await project(t,'处理讲解字幕');
  const request='🌊 保留原声。仅参考海浪，不要沿用背景音乐。\nKeep “do not translate”.';
  const layers=Array.from({length:63},(_,i)=>({id:'cue-'+i,source:'cue-'+i,
    name:'字幕 '+(i+1),component:'Title',from:i*30,to:i*30+27,locked:i%5===2,
    props:{text:i%2?'南半球':'Southern Hemisphere',align:'left'}}));
  const mediaBindings=Array.from({length:42},(_,i)=>({path:'interview/section-'+i+'.wav',
    version:'v'+i,source:'user',role:'reference',reference:i!==0,required:i===1,excluded:i===0,
    referenceOnly:i>1,purpose:i===0?'excluded':i===1?'required':'reference-only',
    ...i===0?{quote:'不要沿用背景音乐'}:i===1?{quote:'保留上一条指令里的原句',hintSource:'agent'}:{}}));
  const selection=layers.map(r=>r.id).reverse();
  const context={composition:id,selectedLayers:layers,mediaBindings,selection,scope:{kind:'selection',ids:selection},frame:17};
  const original=structuredClone(context);
  const fixture=path.resolve(import.meta.dirname,'../../test/native-client-fixture.mjs');
  const log=path.join(root,'requests.jsonl');
  const entry={id:'peer',name:'Offline',protocol:'codex',identity:'peer',
    command:process.execPath,prefix:[fixture,'codex',log,'--capture-only'],nativePath:[]};
  const {createTurnContext}=await import('../../src/turn-context.mjs');
  const canonical=createTurnContext(context);
  const tools={context,catalog:{studio_selection:{}},execute(){assert.fail('未请求额外工具');}};
  const result=await withAgentTools({cwd:root,composition:id,chat:crypto.randomUUID(),prompt:request,signal:t.signal},tools,entry);
  assert.equal(result.answer,'本地响应');
  const records=fs.readFileSync(log,'utf8').trim().split('\n').map(JSON.parse);
  const [sent]=records.filter(row=>row.method==='turn/start');
  const text=sent.params.input.find(block=>block.type==='text').text;
  assert(text.startsWith(request+'\n\n'));
  assert.equal(text.split('不要沿用背景音乐').length,2);
  assert(text.includes('保留上一条指令里的原句'));
  const wire=JSON.parse(text.split('【VidBricks 用户选择与批注上下文】\n')[1].trim().split('\n')[0]).context;
  assert(wire.selectedLayerTable.columns.includes('locked'));
  assert(wire.mediaBindingTable.rows.every(r=>r.path&&r.purpose));
  assert.deepEqual(expand(wire,request),canonical);
  assert.deepEqual(context,original);
  assert(Buffer.byteLength(JSON.stringify(wire))<Buffer.byteLength(JSON.stringify(canonical)));
});

test('非齐次字段、空值和异序选择不合并；新轮次按新数据生成完整与续接提示',()=>{
  const layers=Array.from({length:22},(_,i)=>({id:'layer'+i,name:'layer'+i,source:'part',
    component:'Shape',locked:false,from:0,to:300,...i%3?{parentId:null}:{},...i===4?{locked:true}:{} }));
  const context={selection:layers.map(r=>r.id),selectedLayers:layers,scope:{kind:'selection',ids:['layer4']}};
  const first=promptContext(context);
  assert(!first.selectedLayerTable.columns);
  assert.deepEqual(expand(first),context);
  for(const extra of [{selectedLayerTable:{vendor:1}},{selectedLayers:[]},{selectedLayers:[{id:'a'},{id:'b'}]}]){
    const input={...context,...extra};
    assert.deepEqual(promptContext(input),input);
  }
  const packet=referencePacket({request:'保留未选内容',context,catalog:{studio_selection:{}},skill:'Test skill'});
  const message=referenceMessages(packet);
  const profile={protocol:'acp',permissionProfile:'consult'};
  for(const includeSkill of [true,false])for(const resume of [true,false]){
    assert.equal(message({includeSkill,profile,resume}),referencePrompt({...packet,profile,skill:includeSkill?packet.skill:undefined},{resume}));
  }
  layers[4].name='手动重命名';
  assert(!message().includes('手动重命名'));
  assert(referencePrompt(packet).includes('手动重命名'));
});
