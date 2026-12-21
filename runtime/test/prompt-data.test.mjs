import test from 'node:test';
import assert from 'node:assert/strict';
import {compactFamilies,compactTurns} from '../prompt-data.mjs';
import {visualRequest} from '../../test/legacy/runtime/visual-request.mjs';
import {creationDefaults} from '../creation-defaults.mjs';
import {compileScene} from '../agent-scene.mjs';

test('仅完整连续编号允许简写，缺帧、文件夹、前导零和顺序不变',()=>{
  const paths=Array.from({length:60},(_,i)=>'frames/v'+(i+1)+'.png');
  const groups=[paths,paths.slice().reverse(),paths.filter((_,i)=>i!==3),paths.map(p=>p.replace('v','v0'))];
  const notes=[],packed=compactFamilies(groups,notes);
  assert.deepEqual(packed[0],{prefix:'frames/v',first:1,last:60,suffix:'.png'});
  assert.deepEqual(packed.slice(1),groups.slice(1));
  assert.equal(notes.length,1);
});

test('会话引用仅复用逐字相同的字段，保留重复指令、顺序、接受状态和细微修订',()=>{
  const text='长文本'.repeat(100),notes=[];
  const turns=[{prompt:text,result:text,status:'preview'},{prompt:text,result:text+'!',status:'accepted'},{prompt:text,result:text,status:'preview'}];
  const compact=compactTurns(turns,notes);
  assert.deepEqual(compact[2].prompt,{sameAs:1});
  assert.equal(compact[1].result,text+'!');
  assert.equal(compact[1].status,'accepted');
  assert.equal(notes.length,1);
  assert.equal(turns[2].result,text);
});

test('验收仅合并相同附件，保留素材路径、用户参考和末尾成片证据',()=>{
  const samples=['a','b','c'].map((path,i)=>({kind:'image',path,image:i+1}));
  const images=['a','b','a'].map(data=>({type:'image',mimeType:'image/jpeg',data}));
  const result=visualRequest({samples,images,files:samples,visualRefs:[samples[2]],current:{},program:{},
    checked:{report:{frames:[1]},scene:{objects:[{id:'plate',component:'Shape',size:[150,150]},
      {id:'letter',component:'Artwork',size:[90,108]}]},image:'a'}});
  assert.deepEqual(result.images.map(i=>i.data),['a','b','a']);
  assert.equal(result.images.at(-1).mimeType,'image/png');
  const data=JSON.parse(result.prompt.split('\n').at(-1));
  assert.deepEqual(data.samples,[['a','c'],['b']]);
  assert.deepEqual(data.references,['c']);
  assert.deepEqual(data.layers.map(row=>row.slice(4)),[[150,150],[90,108]]);
});

test('重复声明只展开唯一完整匹配，冲突采样和数量错误继续拒绝',()=>{
  const config={settings:{width:640,height:360,fps:30,seconds:3,count:1},id:'test',files:[],brief:''};
  const row={id:'orb-{i}',kind:'ellipse',repeat:3,size:[30,30],pivot:['100+i*100',120],motion:{y:'10*t'},steps:12};
  const program={objects:[row],editableSets:[{name:'orb',ids:row.id,count:3}]};
  const normal=creationDefaults(program,config);
  assert.deepEqual(normal.editableSets[0].ids,['orb-0','orb-1','orb-2']);
  assert.equal(compileScene(program,config).scene.objects[0].keys.length,13);
  assert.equal(program.objects[0].motion.steps,undefined);
  assert.throws(()=>compileScene({...program,objects:[{...row,motion:{steps:8}}]},config),/冲突/);
  assert.throws(()=>compileScene({...program,editableSets:[{ids:row.id,count:2}]},config),/互不嵌套/);
});

test('按相邻目录折叠，保留引用、指定路径、同名文件和顺序',async()=>{
  const {directoryGroups}=await import('../prompt-data.mjs');
  const names=Array.from({length:12},(_,i)=>i+'.png');
  const files=[{kind:'image',paths:['a.png',...names.map(n=>'a/'+n),...names.map(n=>'b/图/'+n),'last.png']},
    {kind:'image',path:'ref.png',reference:true}];
  const original=structuredClone(files);
  const rows=directoryGroups(files,'保留 a/3.png');
  assert.deepEqual(rows[1],{kind:'image',dir:'b/图/',paths:names});
  assert.deepEqual(rows.flatMap(r=>r.paths?r.paths.map(n=>(r.dir??'')+n):r),[...files[0].paths,files[1]]);
  assert.deepEqual(files,original);
});

test('仅提取本层每帧都显式相同的属性，保留零值、缺失字段和不同缓动',async()=>{
  const {compactEditContext}=await import('../edit-context.mjs');
  const keys=Array.from({length:24},(_,f)=>({f,x:0,y:f,scale:100,ease:f?'smooth':'linear',...(f?{opacity:0}:{})}));
  const objects=Array.from({length:8},(_,i)=>({id:String(i),keys}));
  const original=structuredClone(objects);
  const result=compactEditContext({objects,scope:{ids:objects.map(n=>n.id)}});
  for(const row of result.objects){
    assert.deepEqual(row.keyDefaults,{x:0,scale:100});
    assert.deepEqual(row.keys.map(k=>({...row.keyDefaults,...k})),keys);
  }
  assert.deepEqual(objects,original);
});

test('素材区间保留数字序和文件名序，显式指定、缺帧、重排及前导零不折叠',async()=>{
  const {compactRuns}=await import('../prompt-data.mjs');
  const paths=Array.from({length:80},(_,i)=>i+'.jpg');
  const pack=(paths,brief='')=>compactRuns([{dir:'slides/',kind:'image',paths}],brief,[])[0];
  assert.deepEqual(pack(paths).run,{prefix:'slides/',first:0,last:79,suffix:'.jpg'});
  assert.equal(pack([...paths].sort()).run.lexical,true);
  assert.equal(pack(paths,'使用 slides/28.jpg').paths,paths);
  for(const list of [paths.filter(p=>p!=='9.jpg'),[...paths].reverse(),paths.map(p=>'0'+p)])assert.equal(pack(list).paths,list);
});

test('仅修复坐标公式引号，保留原文，非法表达式继续由编译器拒绝',async()=>{
  const {quotePivotFormulas}=await import('../creation-defaults.mjs');
  const config={settings:{width:640,height:360,fps:30,seconds:3},files:[],id:'s',brief:''};
  const raw='{"objects":[{"kind":"ellipse","id":"point-{i}","repeat":2,"size":[30,30],"pivot":[gridX(i, 2, 120, 80), 30 + floor(i / 2)*90]}]}';
  const result=compileScene(JSON.parse(quotePivotFormulas(raw)),config);
  assert.deepEqual(result.scene.objects.map(o=>o.pivot),[[120,30],[200,30]]);
  const label=JSON.stringify({text:'"pivot":[a,b]',pivot:[3,4]});
  assert.equal(quotePivotFormulas(label),label);
  assert.throws(()=>compileScene(JSON.parse(quotePivotFormulas(raw.replace('gridX','unknownFunction'))),config));
  for(const pair of ['null,3','1,2,3','a[b],2','f(,1']){
    const source='{"pivot":['+pair+']}';
    assert.equal(quotePivotFormulas(source),source);
  }
});

test('内置矩形归一化过大的百分比圆角，不改组件和原始提议',()=>{
  const base={kind:'rectangle',props:{radius:55,tint:'#445566'}};
  const program={objects:[base,{...base,component:'Custom'},{...base,props:{radius:101}}]};
  const output=creationDefaults(program,{});
  assert.deepEqual(output.objects.map(o=>o.props.radius),[50,55,101]);
  assert.equal(base.props.radius,55);
  assert.equal(output.objects[0].props.tint,base.props.tint);
});

test('周期简写逐帧等效，显式采样与原生透明度保留，非法元组不能静默丢失',()=>{
  const config={id:'orbit',brief:'',settings:{width:480,height:480,seconds:8,fps:30},files:[]};
  const base={kind:'ellipse',id:'k{i}',repeat:4,pivot:['60+i*100',200],size:[45,45]};
  const compile=row=>compileScene({objects:[row]},config).scene.objects;
  const short={...base,props:{fill:'#55aa44',opacity:70},motion:{x:[8,3,-1],y:[6,1],steps:55}};
  const original=structuredClone(short);
  assert.deepEqual(compile(short),compile({...base,props:{tint:'#55aa44'},motion:{x:'8*sin(2*pi*3*t-i)',y:'6*sin(2*pi*t)',steps:55,opacity:70}}));
  assert.deepEqual(short,original);
  const fast=compile({...base,motion:{y:[5,60]}})[0];
  assert.equal(fast.keys.length,240);
  assert.ok(fast.keys.some(k=>Math.abs(k.y)>4.9));
  for(const y of [[],[10,0],[30,5,'i'],[5000,1]])assert.throws(()=>compile({...base,motion:{y}}));
});
