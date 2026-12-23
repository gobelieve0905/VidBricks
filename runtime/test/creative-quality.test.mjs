// Offline only. New creative briefs stay in their original partitions.
import assert from 'node:assert/strict';
import test from 'node:test';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {creative} from './corpus/creative-v7.mjs';
import {creative as previous,historical} from './corpus/creative-v6.mjs';
import {planRepair,repairProgram} from '../../test/legacy/runtime/creation-repair.mjs';
import {creationIssue} from '../creation-context.mjs';
import {supplementFrames,trackEvidence} from '../creation-evidence.mjs';
import {patchTool} from '../../src/scene-patch.mjs';
import {compileScene} from '../agent-scene.mjs';
import {arrange} from '../agent-sound.mjs';
import {auditMix} from '../creative-quality.mjs';
import {prepare} from '../host.mjs';
import {wave} from '../../scripts/render/pcm.mjs';
import {levels} from './rule-case.mjs';

test('验收按事件联动与实际起音识别剪辑和规则音效，保留显式配乐及对白角色',async t=>{
  const {registry}=await prepare();
  const sound=wave(Float32Array.from({length:4800},(_,i)=>4000*Math.sin(i*.03)));
  const options={id:'mix',settings:{width:640,height:360,fps:30,seconds:3},files:[{path:'hit.wav',name:'hit',kind:'audio'}],
    brief:'只要音效',autoSound:false};
  const mix=async(scene,data=sound,config=options)=>{
    const job={scene:{...scene,duration:scene.timing.duration},manifest:{compositions:[scene]},values:{positions:{},landings:{}}};
    const files=data instanceof Map?data:new Map([['hit.wav',data]]);
    const assets=new Map([...files].map(([path,bytes])=>['/assets/'+path,['audio/wav',bytes]]));
    return auditMix({registry,job,assets},scene,config,t.signal);
  };
  const action=compileScene(levels(),options).scene;
  assert.equal((await mix(action)).cues,3);
  const title=compileScene({objects:[
    {id:'heading',kind:'text',text:'Welcome',from:10},
    {id:'bell',kind:'audio',path:'hit.wav',from:10}],
    events:[{id:'arrival',name:'入场',base:10,min:10,max:10,targets:['bell']}]},options).scene;
  const report=await mix(title);
  assert.equal(report.status,'passed');
  assert.equal(report.cues,1);
  assert.equal((await mix(title,wave(new Float32Array(4800)))).status,'unverified');
  const audio=title.objects.find(row=>row.audio);
  for(const role of ['music','配乐','voice','dialogue']){
    audio.role=role;
    const checked=await mix(title);
    assert.equal(checked.cues,0);
    assert.equal(checked.music,['music','配乐'].includes(role)?1:0);
    assert.equal(checked.status,'unverified');
  }
  delete audio.role;
  delete title.timing.events;
  assert.equal((await mix(title)).cues,0);
  const score={id:'score',kind:'audio',from:10,sound:{kind:'music',bpm:120,beats:1,
    tracks:[60,64].map(note=>({wave:'sine',notes:[[0,1,note,.1]]}))}};
  const {program,config,sounds,split}=arrange({
    objects:[{id:'heading',kind:'text',text:'Welcome',from:10},score],
    events:[{id:'theme',name:'主题',base:10,min:10,max:10,targets:['score']}]},options);
  const authored=await mix(compileScene(program,config).scene,sounds,{...config,brief:'只要配乐',split,musicRows:[score]});
  assert.equal(authored.status,'passed');
  assert.equal(authored.cues,0);
  assert.equal(authored.music,2);
});

test('V7 分组、主题和固定摘要独立，历史样本不进入创意集',()=>{
  const all=[...creative,...previous,historical];
  for(const key of ['id','brief'])assert.equal(new Set(all.map(row=>row[key])).size,all.length);
  for(const split of ['dev','validation','holdout'])assert.equal(creative.filter(t=>t.split===split).length,2);
  assert.equal(createHash('sha256').update(JSON.stringify(creative)).digest('hex'),
    fs.readFileSync(new URL('corpus/v7.sha256',import.meta.url),'utf8').trim());
});
const {settings}=creative.find(t=>t.split==='dev');
const config={settings,files:[],brief:'',id:'loom'};
const group={id:'shuttle',kind:'group',keys:[{f:0},{f:150,x:200},{f:300,x:0}]};
const tip={id:'tip',kind:'ellipse',parentId:'shuttle',size:[18,18],to:301,keys:[{f:0},{f:301,opacity:65}]};
const body={id:'wood',kind:'rectangle',parentId:'shuttle',size:[120,40],props:{tint:'#a98871'}};
const fixed=[{id:group.id,changes:{keys:[...group.keys.slice(0,2),{f:299,x:0}]}},
  {id:tip.id,changes:{to:300,keys:[{f:0},{f:299,opacity:65}]}}];

test('一次定位组与子轨的出点、关键帧、父级和数值错误，局部请求不附带其他图层',()=>{
  const broken={...tip,parentId:'wood',keys:[{f:0,opacity:150},{f:301}]};
  const program={objects:[group,body,broken]};
  const e=Error('shuttle 关键帧应在图层时间范围内');
  const issue=creationIssue(e,config,program,'/project');
  assert.deepEqual(issue.related.map(i=>i.field),['keys[2].f','parentId','from/to','keys[0].opacity','keys[1].f']);
  assert(!creationIssue(e,{...config,local:{}},program,'/project').related);
  assert(!creationIssue(e,config,{objects:[{id:'expr',from:'i*20',to:'i*20+10'}]},'/project').related);
});
test('批量纠错只移动越界键，严格保留父子关系、有效帧、属性和正常轨道',()=>{
  const program={objects:[group,body,tip]};
  const plan=planRepair(program,{object:'shuttle',reason:'shuttle 关键帧应在图层时间范围内'},settings);
  assert.equal(plan.targets.length,2);
  const result=repairProgram(plan,{deltas:fixed});
  assert.equal(result.objects[1],body);
  assert.equal(result.objects[2].parentId,'shuttle');
  assert.equal(group.keys.at(-1).f,300);
  assert.equal(compileScene(result,config).scene.objects.length,3);
  for(const bad of [{f:149,x:200},{f:150,x:0},{f:150,x:200,ease:'hold'}]){
    const deltas=structuredClone(fixed);
    deltas[0].changes.keys[1]=bad;
    assert.throws(()=>repairProgram(plan,{deltas}));
  }
  const deltas=structuredClone(fixed);
  deltas[0].changes.keys[2].f=149;
  assert.throws(()=>repairProgram(plan,{deltas}));
});
test('Studio 多层写入只改指定字段，有任意无效目标时不写入',async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'vb-patch-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const file=path.join(dir,'scene.json');
  const source={name:'织机',objects:[body,{...group,keys:undefined,motion:{x:'20*t',steps:24}},tip]};
  fs.writeFileSync(file,JSON.stringify(source));
  let writes=0;
  const tool=patchTool(dir,{execute(id,{path,content}){
    writes++;assert.equal(path,'scene.json');fs.writeFileSync(file,content);
  }});
  const color={id:'wood',changes:{props:{radius:5}}};
  for(const bad of [color,{id:'missing',changes:{to:20}},{id:'tip',changes:{id:'swap'}},{id:'tip',changes:{}}])
    await assert.rejects(tool.execute('mock',{patches:[color,bad]}));
  assert.equal(writes,0);
  await tool.execute('mock',{patches:[color,{id:'shuttle',changes:{motion:{steps:40}}}]});
  assert.equal(writes,1);
  const scene=JSON.parse(fs.readFileSync(file));
  assert.deepEqual(scene.objects[0].props,{tint:'#a98871',radius:5});
  assert.deepEqual(scene.objects[1].motion,{x:'20*t',steps:40});
  assert.deepEqual(scene.objects[2],tip);
  assert.equal(scene.name,source.name);
});
test('抽帧保留既有锚点并覆盖瞬时层和运动转折，轨道证据按同帧计算',()=>{
  const objects=[{...group,keys:[{f:0},{f:90,x:80},{f:299,x:0}]},body,
    {...tip,from:47,to:49,keys:undefined}];
  const {scene}=compileScene({objects},config);
  const frames=new Set([0,60,150,239,299]);
  supplementFrames(scene,frames);
  assert.deepEqual([...frames],[0,60,150,239,299,47,90]);
  const tracks=new Map(trackEvidence(scene,{},[0,47,90]));
  assert.equal(tracks.get('tip')[0],null);
  assert(tracks.get('tip')[1]);
  assert.equal(tracks.get('shuttle')[2][0]-tracks.get('shuttle')[0][0],80);
});

test('Pi 对重复状态停止，对新诊断和有效工作不设调用上限',async t=>{
  const {requestPiText}=await import('../../test/legacy/pi.mjs');
  const cwd=fs.mkdtempSync(path.join(os.tmpdir(),'vb-progress-'));
  t.after(()=>fs.rmSync(cwd,{recursive:true,force:true}));
  const executable=path.join(cwd,'offline.cjs');
  fs.writeFileSync(executable,`
if(process.argv.includes('--version')){console.log('1.10.0');process.exit(0)}
const model={provider:'offline',id:'fixture'},send=v=>console.log(JSON.stringify(v));
require('node:readline').createInterface({input:process.stdin}).on('line',line=>{
 const r=JSON.parse(line);
 const data=r.type==='get_state'?{model}:r.type==='get_available_models'?{models:[model]}:{disposition:'started'};
 send({type:'response',id:r.id,success:true,data});
 if(r.type!=='prompt')return;
 const end=(name,error,text)=>send({type:'tool_execution_end',toolName:name,isError:error,result:{content:[{type:'text',text}]}});
 if(['checkpoint','pending','unchanged','ceiling'].includes(r.message)){
   const start=()=>send({type:'tool_execution_start',toolName:'read'});
   const fail=()=>end('video_check',true,'same error');
   fail();
   for(let i=0;i<64;i++)start();
   end('video_patch',false,r.message==='unchanged'?'{"written":[]}':'{"written":["scene.json"]}');
   if(r.message==='pending')end('video_check',false,'pending');
   else send({type:'tool_execution_end',toolName:'video_check',isError:false,
     result:{content:[{type:'image',mimeType:'image/png',data:'AA=='}],details:{frames:[0,1]}}});
   for(let i=0;i<(r.message==='ceiling'?65:1);i++)start();
   fail();
 }else if(r.message==='motion'){
   for(let i=0;i<7;i++){
     end('edit',false,'{"written":["scene.json"]}');
     end('video_check',true,JSON.stringify({code:'MOTION_EXPRESSION',object:'dot',field:'motion.x',frame:3,reason:'invalid',expression:'bad'+i}));
   }
 }else for(let i=0;i<(r.message==='limit'?5:4);i++){
   end('video_patch',false,r.message==='same'?'{"written":[]}':'{"written":["scene.json"]}');
   end('video_check',true,r.message==='repeat'?'same error':'error '+i);
 }
 send({type:'message_end',message:{role:'assistant',stopReason:'stop',content:[{type:'text',text:'ok'}]}});
 send({type:'agent_settled'});
});`);
  let wrote=false;
  const run=prompt=>requestPiText({executable,cwd,studio:true,prompt,model:'offline/fixture',
    onWrite:()=>{wrote=true;},signal:new AbortController().signal});
  assert.equal(await run('new'),'ok');
  assert(wrote);
  await assert.rejects(run('repeat'),/均无变化/);
  assert.equal(await run('same'),'ok');
  assert.equal(await run('limit'),'ok');
  assert.equal(await run('motion'),'ok');
  assert.equal(await run('checkpoint'),'ok');
  await assert.rejects(run('unchanged'),/均无变化/);
  assert.equal(await run('pending'),'ok');
  assert.equal(await run('ceiling'),'ok');
});

test('独立集合拒绝缺失、重复、不可见和嵌套成员，分别报告原因且不改变原稿',()=>{
  const objects=[
    {id:'pot',kind:'group'},
    {id:'leaf',kind:'ellipse',parentId:'pot',size:[15,20]},
    {id:'root',kind:'ellipse',size:[10,8],keys:[{f:0,opacity:0}]}
  ];
  const set={name:'植物',count:5,ids:['pot','leaf','leaf','root','bud']};
  const scene={objects,editableSets:[set]};
  const before=structuredClone(scene);
  assert.throws(()=>compileScene(scene,config),e=>{
    const issue=creationIssue(e,config,scene,'/project');
    for(const phrase of ['缺失 bud','重复 leaf','不可见 root','嵌套 leaf → pot','唯一 ID 4'])
      assert(issue.reason.includes(phrase),issue.reason);
    return true;
  });
  assert.deepEqual(scene,before);
  assert.throws(()=>compileScene({objects,editableSets:[{name:'枝叶',count:2,prefix:'le'}]},config),/前缀 le.*匹配 1/);
  assert.throws(()=>compileScene({objects,editableSets:[{name:'枝叶',count:2,ids:'leaf'}]},config),/ids.*数组/);
});

test('保留主体的编辑能力时只用主体名匹配，保留原始约束和真实同名图层',async()=>{
  const {creationIntent,reviewChoices}=await import('../creation-intent.mjs');
  const {brief:prompt,settings}=creative.find(t=>t.split==='dev'&&t.id==='terrarium');
  const intent=creationIntent({prompt,settings,newVideo:true});
  const requested=intent.user.records.filter(r=>r.field==='presence');
  assert.deepEqual(requested.map(r=>r.object),['瓶壁','叶片','种子']);
  assert.match(requested.at(-1).raw,/独立编辑能力/);
  const objects=['瓶壁','叶片','种子'].map((name,i)=>({id:'item-'+i,name,kind:'ellipse',size:[30,40]}));
  const verify=rows=>{
    const p={objects:rows};
    const {scene}=compileScene(p,{...config,settings});
    reviewChoices(p,scene,intent,{portable:[],explicit:new Set()},[]);
  };
  verify(objects);
  assert.throws(()=>verify(objects.slice(0,2)),/缺少要求保留的 种子/);
  const name='人物的单独可编辑性';
  const doc={manifest:{compositions:[{id:'s',objects:[{id:'title',name}]}]}};
  const literal=creationIntent({prompt:'保留'+name,doc,id:'s'});
  assert(literal.user.records.some(r=>r.object===name));
});
