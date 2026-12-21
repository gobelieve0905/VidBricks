// Offline only. RPC is serviced by a local deterministic fixture.
import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {requestPiText} from '../../test/legacy/pi.mjs';
import {appendTool} from '../../src/scene-append.mjs';
import {creationDefaults} from '../creation-defaults.mjs';
import {formula} from '../creation-formula.mjs';
import {schema} from '../src/schema.mjs';
import {studioAgent} from '../../test/legacy/runtime/studio-agent.mjs';
import {creative,historical} from './corpus/creative-v6.mjs';
import {fixture} from './creation-case.mjs';

function temp(t){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'vb-creative-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  return dir;
}
test('创意集按主题隔离并固定参考，历史工程单列',()=>{
  assert.equal(new Set(creative.map(t=>t.id)).size,creative.length);
  assert.equal(new Set(creative.map(t=>t.brief)).size,creative.length);
  for(const split of ['dev','validation','holdout'])assert.equal(creative.filter(t=>t.split===split).length,2);
  assert.equal(historical.split,'history');
  assert.equal(createHash('sha256').update(JSON.stringify([creative,historical])).digest('hex'),
    fs.readFileSync(new URL('corpus/v6.sha256',import.meta.url),'utf8').trim());
});

test('只兼容明确的原生结构和白名单算式，不执行属性访问或覆盖组件',()=>{
  const rows=[{id:'label',type:'text',props:{text:'原稿',color:'#aaaaaa',fontSize:36}},
    {id:'panel',kind:'rect'},{id:'circle',type:'circle',size:[70,70]},
    {id:'conflict',kind:'text',text:'old',props:{text:'new'}},{id:'custom',component:'Logo',type:'text',props:{text:'raw'}}];
  const original=structuredClone(rows);
  const normalized=creationDefaults({objects:rows},{files:[]}).objects;
  assert.deepEqual(rows,original);
  assert.equal(normalized[0].text,'原稿');
  assert.equal(normalized[0].props,undefined);
  assert.equal(normalized[1].kind,'rectangle');
  assert.equal(normalized[2].kind,'ellipse');
  assert.deepEqual(normalized.slice(3),original.slice(3));
  assert.equal(formula('Math.sin(Math.PI*t)')({t:.5}),1);
  for(const bad of ['Math.random()','Math["sin"](t)','Math.constructor()','foo.PI','Math.PI.valueOf()'])assert.throws(()=>formula(bad));
});

test('追加图层保留完整根级信息，重复和残缺批次不能部分写入',async t=>{
  const root=temp(t),file=path.join(root,'scene.json');
  const tool=appendTool(root,{execute(_,args){assert.equal(args.path,'scene.json');fs.writeFileSync(file,args.content);}});
  fs.writeFileSync(file,JSON.stringify({objects:[{id:'first'}],shots:[{name:'a'}]}));
  const append=objects=>tool.execute('offline',{objects});
  await append([{id:'second',kind:'text',text:'HI'}]);
  const saved=fs.readFileSync(file,'utf8');
  assert.deepEqual(JSON.parse(saved),{objects:[{id:'first'},{id:'second',kind:'text',text:'HI'}],shots:[{name:'a'}]});
  for(const rows of [[],[{id:'third'},{id:'first'}],[{id:'d'},{id:'d'}],[{}]])await assert.rejects(append(rows));
  assert.equal(fs.readFileSync(file,'utf8'),saved);
});

test('Pi 长度中止后在原 Studio 会话随工作稿进度续写，拒绝未完成输出',async t=>{
  const cwd=temp(t),executable=path.join(cwd,'offline.cjs');
  fs.writeFileSync(executable,`
if(process.argv.includes('--version')){console.log('1.10.0');process.exit(0)}
const model={provider:'offline',id:'fixture'},send=v=>console.log(JSON.stringify(v));
let calls=0;
require('node:readline').createInterface({input:process.stdin}).on('line',line=>{
 const r=JSON.parse(line);
 const data=r.type==='get_state'?{model}:r.type==='get_available_models'?{models:[model]}:{disposition:'started'};
 send({type:'response',id:r.id,success:true,data});
 if(r.type!=='prompt')return;
 const done=++calls===2&&r.message.includes('video_append')&&!r.images&&!require('node:fs').existsSync('limit');
 send({type:'message_end',message:{role:'assistant',stopReason:done?'stop':'length',content:[{type:'text',text:done?'{}':'partial'}]}});
 send({type:'agent_settled'});
});`);
  const run=studio=>requestPiText({executable,cwd,studio,prompt:'test',model:'offline/fixture',signal:new AbortController().signal});
  assert.equal(await run(true),'{}');
  await assert.rejects(run(false),{code:'PI_OUTPUT_LIMIT'});
  fs.writeFileSync(path.join(cwd,'limit'),'');
  await assert.rejects(run(true),{code:'PI_OUTPUT_LIMIT'});
});

test('截断后恢复整片，纯原生层也送审，复审格式错误保留结果且不重发抽帧',async t=>{
  const directory=temp(t),{doc,id}=fixture(directory,false),p=creative[0];
  const calls=[],pictures=[];
  const invoke=async({studio,prompt,images,report})=>{
    calls.push(!!studio);
    if(calls.length===1)throw Object.assign(Error('截断'),{code:'PI_OUTPUT_LIMIT'});
    if(studio){
      assert.match(prompt,/长度上限/);
      report({phase:'request',supportsImages:true});
      return JSON.stringify({objects:[
        {id:'sky',kind:'rectangle',size:[640,640],props:{tint:'#fff3d8',radius:0}},
        {id:'disc',kind:'ellipse',size:[360,360],props:{tint:'#122644'}},
        {id:'dot',kind:'ellipse',size:[22,22],props:{tint:'#ffffff'},motion:{x:'120*Math.cos(2*Math.PI*t)',y:'120*Math.sin(2*Math.PI*t)'}},
        {id:'label',kind:'ellipse',size:[64,64],props:{tint:'#ff8833'}},
        {id:'title',type:'text',pivot:[320,560],size:[180,48],props:{text:'SPIN',color:'#122644'}}]});
    }
    assert.equal(images.at(-1).mimeType,'image/png');
    pictures.push(images.at(-1).data);
    return pictures.length===1?'broken':'{"pass":true}';
  };
  const result=await studioAgent({directory,state:{job:{manifest:doc.manifest},registry:schema(doc.manifest)},
    signal:new AbortController().signal,report(){},invoke},{doc,id,newVideo:true,prompt:p.brief,settings:p.settings},[],{});
  assert.deepEqual(calls,[true,true,false]);
  assert.equal(pictures.length,1);
  assert.match(result.report.validation.warnings.join(' '),/复核未完成/);
  assert.equal(result.scene.objects.length,5);
});

test('多批搭建折线地铁，复审退回后只改终点，禁止读取未授权绝对路径',async t=>{
  const {execFileSync}=await import('node:child_process');
  const directory=temp(t),{doc,id}=fixture(directory,false),p=creative[1];
  const rect=(id,pivot,size,tint)=>({id,pivot,size,kind:'rectangle',props:{tint,radius:0}});
  const batches=[
    [rect('night',[400,225],[800,450],'#14233a'),{id:'route',kind:'group',role:'折线路径'},
      {...rect('h',[360,340],[520,10],'#639fbf'),parentId:'route'},
      {...rect('v',[620,220],[10,240],'#639fbf'),parentId:'route'}],
    [{id:'start',kind:'ellipse',pivot:[100,340],size:[40,40],props:{tint:'#ffffff'}},
      {id:'end',kind:'ellipse',pivot:[620,100],size:[60,60],props:{tint:'#aaccee'}}],
    [{...rect('train',[100,340],[50,30],'#ffe977'),keys:[{f:0},{f:180,x:520},{f:315,x:520,y:-240},{f:359,x:520,y:-240}]}]
  ];
  let calls=0;
  let rejected;
  const tools=new URL('../../test/legacy/studio-generation-tools.mjs',import.meta.url).href;
  const invoke=async({studio,cwd,report,onWrite,images,prompt})=>{
    calls++;
    if(!studio){
      assert(images.at(-1).data);
      if(calls===2)rejected=images.at(-1).data;
      else assert.notEqual(images.at(-1).data,rejected);
      assert.equal(images.length,1);
      return calls===2?'{"pass":false,"objective":true,"requirement":"终点最后亮起","frame":359,"issues":["终点没有亮起"]}':'{"pass":true}';
    }
    report({phase:'request',supportsImages:true});
    if(calls===1){
      execFileSync(process.execPath,['--input-type=module','-e',`
        import register from ${JSON.stringify(tools)};
        import assert from 'node:assert/strict';
        const tools=new Map();
        register({registerTool:t=>tools.set(t.name,t)});
        const run=(name,args)=>tools.get(name).execute('mock',args);
        await assert.rejects(run('read',{path:'/etc/passwd'}));
        const skill=await run('read',{path:${JSON.stringify(fileURLToPath(new URL('../../skills/vidbricks/SKILL.md',import.meta.url)))}});
        assert.match(skill.content[0].text,/VidBricks/);
        await run('write',{path:'scene.json',content:JSON.stringify({objects:[],editableSets:[{name:'独立的站点',count:2,ids:['start','end']}]})});
        for(const objects of ${JSON.stringify(batches)})await run('video_append',{objects});
      `],{cwd});
    }else{
      assert.match(prompt,/终点没有亮起/);
      assert.match(prompt,/上一版未通过验收/);
      assert.equal(images.at(-1).data,rejected);
      const file=path.join(cwd,'scene.json'),scene=JSON.parse(fs.readFileSync(file));
      assert.deepEqual(scene.objects,batches.flat());
      scene.objects.find(o=>o.id==='end').keys=[{f:0,opacity:50},{f:314,opacity:50},{f:315,opacity:100}];
      fs.writeFileSync(file,JSON.stringify(scene));
    }
    onWrite();
    return 'checked';
  };
  const r=await studioAgent({directory,state:{job:{manifest:doc.manifest},registry:schema(doc.manifest)},
    signal:new AbortController().signal,report(){},invoke},{doc,id,newVideo:true,prompt:p.brief,settings:p.settings},[],{});
  assert.equal(calls,4);
  assert.deepEqual(r.program.objects.filter(o=>o.id!=='end'),batches.flat().filter(o=>o.id!=='end'));
  assert.equal(r.scene.objects.find(o=>o.id==='end').keys.at(-1).f,315);
});

test('单成员声明必须有名字和唯一明确可见的 ID，不得虚增实例数',async()=>{
  const {compileScene}=await import('../agent-scene.mjs');
  const config={id:'station',files:[],brief:'',settings:creative[1].settings};
  const set={name:'终点标志',count:1,ids:['marker']};
  const marker={id:'marker',kind:'ellipse',size:[60,60]};
  const run=(s,layer=marker,extra={})=>compileScene({objects:[layer],editableSets:[s]},{...config,...extra});
  assert.deepEqual(run(set).subjects,['marker']);
  for(const invalid of [{...set,name:''},{...set,ids:['missing']},{...set,prefix:'mark'},{...set,ids:['marker','marker']}])
    assert.throws(()=>run(invalid));
  assert.throws(()=>run(set,{...marker,keys:[{f:0,opacity:0}]}));
  assert.throws(()=>run(set,marker,{expectedSubjects:2}));
});

test('混合数量的类别提示区分单对象角色和重复集合',async()=>{
  const {creationPrompt}=await import('../creation-context.mjs');
  const prompt=creationPrompt({files:[],brief:'独立元素',intent:{user:{}},assertions:{categories:[{name:'主角',count:1},{name:'配角',count:3}]}},{},[],[]);
  assert.match(prompt,/数量为 1.*role.*至少为 2.*editableSets/);
});

test('分批创作校验指出出错的绝对帧、子层和父层，不擅自移动图层',async()=>{
  const {compileScene}=await import('../agent-scene.mjs');
  const {creationIssue}=await import('../creation-context.mjs');
  const config={id:'test',files:[],brief:'',settings:creative[1].settings};
  const base={id:'base',kind:'rectangle',size:[180,90]};
  const dot={id:'glow',parentId:'base',kind:'ellipse',size:[24,24],from:24,to:60,keys:[{f:24},{f:60}]};
  const program={objects:[base,dot]};
  const diagnose=check=>assert.throws(()=>compileScene(program,config),e=>{
    const issue=creationIssue(e,config,program,'/work');
    assert.equal(issue.object,dot.id);
    check(issue);
    return true;
  });
  diagnose(i=>{
    assert.equal(i.frame,60);
    assert.equal(i.code,'TRACK_TIMING');
    assert.match(i.reason,/24 至 59/);
  });
  dot.keys[1].f=59;
  diagnose(i=>{
    assert.equal(i.code,'TRACK_BINDING');
    assert.match(i.reason,/base/);
    assert.match(i.fix,/kind:group/);
  });
  base.parentId=dot.parentId='pair';
  program.objects.push({id:'pair',kind:'group'});
  assert.deepEqual(compileScene(program,config).scene.objects.map(o=>o.id),['base','glow','pair']);
});

test('运动表达式支持有限数学与短路逻辑，拒绝任意调用并定位到实例、通道和帧',async()=>{
  const {compileScene}=await import('../agent-scene.mjs');
  const {creationIssue}=await import('../creation-context.mjs');
  const config={id:'test',files:[],brief:'',settings:creative[1].settings};
  assert.equal(formula('!i && t==0.5 ? Math.sign(t)*2**3 : 0')({i:0,t:.5}),8);
  assert.equal(formula('t || 7')({t:0}),7);
  for(const [expression,frame] of [['t?1:globalThis.fetch(0)',4],['1/(f-11)',11],['t +',4]]){
    const program={objects:[{id:'disk-{i}',repeat:2,kind:'ellipse',from:4,to:25,motion:{x:expression}}]};
    assert.throws(()=>compileScene(program,config),e=>{
      const issue=creationIssue(e,config,program,'/work');
      assert.deepEqual([issue.code,issue.object,issue.field,issue.expression,issue.frame],
        ['MOTION_EXPRESSION','disk-0','motion.x',expression,frame]);
      return true;
    });
  }
});
