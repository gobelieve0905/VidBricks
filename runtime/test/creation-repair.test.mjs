import test from 'node:test';
import assert from 'node:assert/strict';
import {planRepair,repairProgram} from '../../test/legacy/runtime/creation-repair.mjs';
import {creationDefaults} from '../creation-defaults.mjs';
const settings={fps:30,seconds:3};
const row={id:'stripe',kind:'rectangle',motion:{steps:-2,y:'15*t'}};
const other={id:'caption',kind:'text',text:'DO_NOT_SEND'};
const make=(target=row,reason='stripe 运动采样需 1–360 步')=>
  planRepair({objects:[target,other]},{object:'stripe',reason},settings);
const delta=changes=>({delta:{id:'stripe',changes}});

test('补丁只变更错误字段，保留其余图层和动作，拒绝替换目标',()=>{
  const plan=make();
  assert(!plan.prompt.includes(other.text));
  const result=repairProgram(plan,delta({motion:{steps:40}}));
  assert.deepEqual(result.objects[0].motion,{steps:40,y:'15*t'});
  assert.equal(result.objects[1],other);
  assert.equal(row.motion.steps,-2);
  for(const bad of [delta({motion:{steps:30,x:0}}),delta({props:{}}),delta({id:'other'}),
    {delta:{id:'caption',changes:{motion:{steps:30}}}},{objects:[]}]){
    assert.throws(()=>repairProgram(plan,bad));
  }
  assert(!make({...row,repeat:3}));
  assert(!make(row,'全局错误 stripe 运动采样需 1–360 步'));
  assert(!make({...row,component:'Component'}));
});

test('关键帧补丁不允许改动有效时刻、位置、透明度或删除轨迹',()=>{
  const keys=[{f:0,x:0},{f:90,x:77}];
  const plan=make({id:'stripe',kind:'ellipse',keys},'stripe 关键帧应在图层时间范围内');
  const fixed=[keys[0],{f:89,x:77}];
  assert.deepEqual(repairProgram(plan,delta({keys:fixed})).objects[0].keys,fixed);
  for(const bad of [[],[{f:1,x:0},fixed[1]],[keys[0],{f:89,x:88}]]){
    assert.throws(()=>repairProgram(plan,delta({keys:bad})));
  }
});

test('原生图形兼容颜色简写，不覆盖显式 tint、文字及自定义组件',()=>{
  const base={kind:'ellipse',color:'#012abc'};
  const input={objects:[base,{...base,props:{tint:'#555555'}},{...base,kind:'text'},{...base,component:'Brand'}]};
  const out=creationDefaults(input,{settings,files:[]});
  assert.deepEqual(out.objects.map(o=>o.props?.tint),['#012abc','#555555',undefined,undefined]);
  assert.equal(base.props,undefined);
});

test('局部回复越界时不写入错误对象，最后一次仍可完整恢复',async()=>{
  const {withProject}=await import('./corpus/suite.mjs');
  const {generationV2}=await import('./corpus/generation-v2.mjs');
  const {studioAgent}=await import('../../test/legacy/runtime/studio-agent.mjs');
  const {schema}=await import('../src/schema.mjs');
  const p=generationV2.find(o=>o.split==='dev');
  await withProject(p,async({dir,scene,blank,generation})=>{
    const original={objects:p.objects},bad=structuredClone(original);
    bad.objects.find(o=>o.motion).motion.steps=-1;
    const seen=[];
    const invoke=async({prompt})=>{
      seen.push(prompt.includes('repairTarget'));
      if(seen.length===1)return JSON.stringify(bad);
      if(seen.length===2)return JSON.stringify({delta:{id:p.objects[0].id,changes:{motion:{steps:15}}}});
      return JSON.stringify(original);
    };
    const result=await studioAgent({directory:dir,state:{job:{manifest:blank.manifest},registry:schema(blank.manifest)},
      signal:new AbortController().signal,report(){},invoke},
      {id:scene.id,doc:blank,newVideo:true,prompt:p.brief,settings:generation.settings,autoMedia:true,autoSound:false},generation.files,{});
    assert.deepEqual(seen,[false,true,false]);
    assert.deepEqual(result.scene.objects,scene.objects);
  });
});

test('关联对象按字段原子修复，保留父轨、正常兄弟、运动曲线及其他时间边界',()=>{
  const siblings=[{id:'frame',kind:'group'},other,{...row,parentId:'frame',from:2},
    {id:'pin',kind:'ellipse',parentId:'frame',to:91},{id:'note',kind:'text',anchor:'pin',from:-1}];
  const original=structuredClone(siblings);
  const plan=planRepair({objects:siblings},{object:'stripe',reason:'stripe 运动采样需 1–360 步'},settings);
  const deltas=[{id:'stripe',changes:{motion:{steps:32}}},{id:'pin',changes:{to:90}},{id:'note',changes:{from:0}}];
  assert.equal(plan.targets.length,3);
  assert(!plan.prompt.includes(other.text));
  const out=repairProgram(plan,{deltas}).objects;
  assert.equal(out[0],siblings[0]);
  assert.equal(out[1],siblings[1]);
  assert.deepEqual(out[2].motion,{steps:32,y:'15*t'});
  assert.equal(out[3].parentId,'frame');
  assert.equal(out[4].anchor,'pin');
  const replace=change=>({deltas:[deltas[0],change,deltas[2]]});
  for(const bad of [{deltas:deltas.slice(1)},replace(deltas[0]),replace({id:'frame',changes:{to:90}}),
    replace({id:'pin',changes:{to:89}}),replace({id:'pin',changes:{to:90,from:0}})]){
    assert.throws(()=>repairProgram(plan,bad));
  }
  assert.deepEqual(siblings,original);
});
