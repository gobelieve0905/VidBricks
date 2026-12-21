import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {fixture} from './creation-case.mjs';
import {studioAgent} from '../../test/legacy/runtime/studio-agent.mjs';
import {finishResources} from '../../test/legacy/runtime/ad-project-sound.mjs';
import {allowReuse,resourceNeeds} from '../resource-plan.mjs';
import {rankResources,searchCandidates} from '../resource-selection.mjs';
import {analyzeCue,cueFit} from '../../test/legacy/runtime/library-audio.mjs';
import {templates} from '../src/effects.mjs';
import {wave} from '../../scripts/render/pcm.mjs';
import {readPcm} from '../../scripts/render/read-audio.mjs';
import {saveJson} from '../../src/files.mjs';
import {checkDesktopProject} from '../../src/migration.mjs';

const prompt='制作一条休闲游戏广告创意';
const visual={id:'ball',name:'点击',kind:'ellipse',size:[92,92],keys:[{f:0},{f:17,x:40}]};
const motion={target:'ball',kind:'motion',query:'果冻弹入',duration:.6};
const tap={kind:'audio',frame:17,query:'轻触按键'};
const credit={author:'Fixture',license:'CC0-1.0',version:'1'};
const item={id:'tap',kind:'audio',name:'轻触按键',duration:.14,...credit};
const bounce={id:'bounce',kind:'motion',name:'果冻弹入',duration:.6,...credit};
const effect={...templates[0],name:bounce.name,program:undefined,duration:.6};
const tone=wave(Float32Array.from({length:6720},(_,i)=>i<960?0:12000*Math.sin(i*.29)*(1-(i-960)/5760)));
const silence=wave(new Float32Array(3200));
function lib(hits){
  return async request=>{
    hits.push(request);
    if(request.action==='catalog')return {revision:2,items:[{...item,id:'bad'},item,bounce]};
    if(request.id==='bounce')return {effect};
    return {credit,wav:(request.id==='bad'?silence:tone).toString('base64')};
  };
}
function setup(t){
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'vb-library-test-'));
  t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
  const body={...fixture(directory,false),prompt,newVideo:true};
  return {body,directory};
}

test('明确约束禁止访问，已有音轨和非素材图层不进入替换范围',()=>{
  for(const brief of ['不要使用公开库','不复用','只用工程素材','只用现有资源','no public library','禁止联网','必须原创'])assert(!allowReuse(brief),brief);
  assert(!allowReuse(prompt,'free'));
  assert(allowReuse(prompt));
  assert(allowReuse('优先公开库，不符合要求就原创'));
  assert.deepEqual(resourceNeeds({objects:[{id:'bed',sound:{kind:'music'}}],resourcePlan:[{...tap,target:'bed'}]},[]),[]);
});
test('匹配坚持动作、材质、质感、排除项与授权，返回有上限的摘要',async()=>{
  for(const query of ['金属轻触','厚重点击','木板拍击','玻璃轻碰','金币'])assert.deepEqual(rankResources({...tap,query},[item]),[]);
  assert.deepEqual(rankResources({...tap,avoid:['点击']},[item]),[]);
  assert.deepEqual(rankResources(tap,[{...item,license:'unknown'},{...item,tags:'人声'}]),[]);
  const result=await searchCandidates(Array(6).fill(tap),[],async()=>({items:Array(50).fill({...item,peaks:[9],notice:'license'})}));
  assert.equal(result.results[0].length,3);
  assert(!JSON.stringify(result).includes('peaks'));
  assert(Buffer.byteLength(JSON.stringify(result))<5500);
  await assert.rejects(searchCandidates(Array(7).fill(tap),[],null));
});
test('音效读取真实起音、音色和尾音，拒绝静音、裁切和破损数据',()=>{
  const cue=analyzeCue(tone);
  assert(cue.features.onset>.019&&cue.features.onset<.021);
  assert(cue.features.brightness>.1&&cue.features.tail>.09);
  assert.equal(cueFit(cue.features,tap.query,.05,30),undefined);
  const out=cue.render(credit);
  assert(out.includes(Buffer.from(credit.author)));
  assert(readPcm(out).findIndex(v=>Math.abs(v)>.01)<300);
  assert(!analyzeCue(silence));
  assert(!analyzeCue(tone.subarray(0,120)));
  assert(!analyzeCue(wave(new Float32Array(3000).fill(32767))));
});
test('App 使用真实工程抽帧和混音，丢弃静音候选，素材可编辑且仅调用一次模拟模型',async t=>{
  const {directory,body}=setup(t),hits=[];
  let calls=0;
  const ctx={directory,signal:AbortSignal.timeout(45000),state:{job:body.doc,registry:new Map()},library:lib(hits),
    invoke:async({reuse,prompt})=>{
      calls++;
      assert(reuse&&prompt.includes('resourcePlan'));
      return JSON.stringify({objects:[visual],resourcePlan:[motion,tap]});
    }};
  const result=await studioAgent(ctx,body,body.media,{});
  assert.equal(calls,1);
  assert.deepEqual(result.report.resourceTrials.map(t=>t.id),['bounce','tap'],JSON.stringify({trials:result.report.resourceTrials,hits}));
  assert.equal(hits.length,4);
  assert.equal(result.report.resourceTrials[0].frame,0);
  assert(!result.report.validation.warnings.length);
  assert.equal(result.scene.objects.find(r=>r.id==='ball').effects[0].type,'bounce');
  const row=result.scene.objects.find(n=>n.anchor==='ball'&&n.audio);
  assert.equal(row.from,17);
  const wav=fs.readFileSync(path.join(directory,'public',row.content.asset.default));
  assert(wav.includes(Buffer.from(credit.author)));
  assert(result.scene.objects.some(n=>n.component==='Music'));
  assert(!result.scene.objects.some(n=>n.id==='vb-cue-stem2'));
  assert(!result.program.resourcePlan);
});
test('CLI 新工程使用相同试用逻辑，保留可编辑音乐和动作音效',async t=>{
  const {directory,body}=setup(t),hits=[];
  const {manifest}=body.doc,scene=manifest.compositions[0];
  scene.timing.events=[];
  scene.objects=[{id:'ball',name:'点击',component:'Shape',scalable:true,pivot:[120,100],size:[80,80],from:0,to:90,
    keys:visual.keys.map(k=>({x:0,y:0,opacity:100,scale:100,ease:'smooth',...k}))}];
  manifest.componentVersions.Shape=1;
  scene.resourcePlan=[motion,tap];
  const report=await finishResources(directory,manifest,prompt,{ad:true,reuse:true,library:lib(hits),signal:AbortSignal.timeout(45000)});
  assert.deepEqual(report.map(t=>t.id),['bounce','tap'],JSON.stringify({report,hits}));
  saveJson(path.join(directory,'vidbricks-project.json'),manifest);
  checkDesktopProject(directory,{edits:true});
  assert.equal(manifest.resources.portable[0].effect.originCredit.id,'bounce');
  const rows=manifest.compositions[0].objects;
  assert(rows.some(n=>n.component==='Music')&&rows.some(n=>n.component==='AgentSfx'&&n.from===17));
});

test('目录有命中但动作幅度不安全、音效静音或许可缺失时，整片仍使用原创',async t=>{
  const {directory,body}=setup(t),requests=[];
  const library=async q=>{
    requests.push(q);
    if(q.action==='catalog')return {revision:1,items:[bounce,item,{...item,id:'mit',license:'MIT'}]};
    if(q.id==='bounce')return {effect:{...effect,strength:9}};
    if(q.id==='mit')return {credit:{...credit,license:'MIT'},wav:tone.toString('base64')};
    return {credit,wav:silence.toString('base64')};
  };
  const ctx={directory,signal:AbortSignal.timeout(45000),state:{job:body.doc,registry:new Map()},library,
    invoke:async()=>JSON.stringify({objects:[visual],resourcePlan:[motion,tap]})};
  const result=await studioAgent(ctx,body,body.media,{});
  assert.equal(requests.length,4);
  assert.deepEqual(result.report.resourceTrials.map(t=>t.from),['original','original']);
  assert(!result.program.effectDefinitions);
  assert(result.program.objects.find(r=>r.id==='vb-cue').sound);
  assert(result.scene.objects.some(r=>r.id==='vb-cue-stem2'&&r.from===17));
  for(const file of result.generatedSounds)assert(fs.readFileSync(path.join(directory,'public',file.path)).includes(Buffer.from('vbS1')));
});

test('禁用公开库时不检索，不接受声明绕过限制，禁用音效不影响配乐',async t=>{
  const {directory,body}=setup(t);
  let calls=0;
  const ctx={directory,signal:AbortSignal.timeout(45000),state:{job:body.doc,registry:new Map()},
    library:async()=>{calls++;throw Error('unexpected');},
    invoke:async({reuse})=>{
      assert(!reuse);
      return JSON.stringify({objects:[visual],resourcePlan:[motion,tap]});
    }};
  const result=await studioAgent(ctx,{...body,prompt:prompt+'，禁止联网，不要音效'},body.media,{});
  assert.equal(calls,0);
  assert(!result.report.resourceTrials);
  assert(result.scene.objects.some(r=>r.component==='Music'));
  assert(!result.scene.objects.some(r=>r.component==='AgentSfx'));
});

test('两个候选都必须经过画面验证，首个效果被遮挡时选择可见方案',async t=>{
  const {directory,body}=setup(t);
  const {manifest}=body.doc,scene=manifest.compositions[0];
  scene.timing.events=[];
  scene.objects=[{id:'ball',name:'球',component:'Shape',scalable:true,pivot:[120,100],size:[80,80],from:0,to:90}];
  manifest.componentVersions.Shape=1;
  saveJson(path.join(directory,'vidbricks-project.json'),manifest);
  const {prepare}=await import('../host.mjs');
  const {chooseResources}=await import('../../test/legacy/runtime/library-trial.mjs');
  const {PNG}=await import('pngjs');
  const snapshot=await prepare({directory,id:scene.id});
  const library=async q=>q.action==='catalog'?{revision:1,items:[bounce,{...bounce,id:'second'}]}:
    {effect:{...effect,strength:q.id==='second'?.7:1}};
  let renders=0;
  const render=async s=>{
    renders++;
    const image=new PNG({width:160,height:100});
    if(s.job.manifest.compositions[0].objects[0].effects?.[0]?.strength===.7)image.data.fill(255,4000,4200);
    return PNG.sync.write(image);
  };
  const result=await chooseResources({snapshot,plans:[motion],files:[],library,directory,render});
  assert.equal(renders,3);
  assert.equal(result.decisions[0].id,'second');
  assert(!snapshot.job.manifest.compositions[0].objects[0].effects);
});

test('制作工具始终允许工程内批量检索，仅启用时读取公开库，不重复读库或泄露工程信息',async()=>{
  const {registerTools}=await import('../../test/legacy/generation-tools.mjs');
  const previous=process.env.VIDBRICKS_LIBRARY;
  const hits=[];
  try{
    for(const enabled of [false,true]){
      process.env.VIDBRICKS_LIBRARY=enabled?'1':'0';
      const tools=new Map();
      registerTools({registerTool:t=>tools.set(t.name,t)},true,lib(hits));
      const tool=tools.get('video_resources');
      assert.ok('queries' in tool.parameters.properties);
      const query=async()=> (await tool.execute('trial',{queries:[motion,tap]})).content[0].text;
      const actual={queries:['Tile','Title','Backdrop'].map(query=>({kind:'component',query})),limit:20};
      const batch=JSON.parse((await tool.execute('trial',actual)).content[0].text);
      assert.equal(batch.results.length,3);
      assert.deepEqual(batch.results.map(rows=>rows[0].component),['Tile','Title','Backdrop']);
      const tile=JSON.parse((await tool.execute('trial',{kind:'component',query:'Tile'})).content[0].text);
      assert.equal(tile.items[0].source,'registered');
      assert.equal(tile.items[0].props.tint.type,'color');
      assert.equal(tile.items[0].id,undefined);
      const page=JSON.parse((await tool.execute('trial',{kind:'component',limit:1,offset:tile.total})).content[0].text);
      assert.equal(page.items.length,1);
      assert.deepEqual(hits,[]);
      if(!enabled){
        assert.equal(JSON.parse(await query()).results.length,2);
        assert.deepEqual(hits,[]);
      }else{
        const response=await query();
        assert.equal(JSON.parse(response).results[0][0].id,'bounce');
        assert(!/sha256|notice|peaks|wav|bytes/.test(response));
        assert.equal(await query(),response);
      }
    }
    assert.deepEqual(hits,[{action:'catalog'}]);
  }finally{
    if(previous===undefined)delete process.env.VIDBRICKS_LIBRARY;
    else process.env.VIDBRICKS_LIBRARY=previous;
  }
});
