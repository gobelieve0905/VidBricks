import {legacyEngine,engineFolder} from '../src/legacy-identity.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {test} from 'node:test';
import {editLayers,layerGraph,layerFrame,changePose,sourceToFrame,duplicateLayers} from '../src/layers.mjs';
import {checkEdits,scanAnimation} from '../src/animation-check.mjs';
import {frameCases} from '../src/animation-render.mjs';
import {migrateAnimation} from '../src/animation-migrate.mjs';
import {layerRequest} from '../src/layer-api.mjs';
import {readRefinement} from '../src/refine-store.mjs';

const base={positions:{},landings:{}};
const node=(id,attrs)=>({id,name:id,component:id,pivot:[100,100],scalable:true,...attrs});
const banner=node('banner',{group:true,link:'action',from:0,to:62,
  animation:{enter:{type:'fadeIn',duration:10},exit:{type:'scaleOut',duration:11}}});
const cue=node('cue',{component:'AgentSfx',audio:true,link:'action',related:true,anchor:'banner',from:51,to:57,
  content:{asset:{kind:'audio',default:'a.wav',options:[{path:'a.wav',name:'A'}]}}});
const scene={id:'Demo',layerVersion:1,animationVersion:1,duration:300,width:300,height:200,
  objects:[cue,banner,node('text',{parentId:'banner',from:0,to:62}),node('short',{parentId:'banner',to:25}),node('music',{audio:true})]};
function build(changes={},spec=scene,initial=base){
  const values=editLayers(spec,initial,changes),graph=layerGraph(spec,values);
  const at=(f,id='banner')=>layerFrame(graph,values,f).nodes.get(id);
  return {values,graph,at,get:id=>graph.nodes.get(id)};
}

test('#8 extending the parent preserves the peak, aligns child and cue, then exits at 166',()=>{
  const {get,at}=build({banner:{out:177}});
  assert.equal(get('banner').clock.exitStart,166);
  assert.equal(get('text').cutOut,177);
  assert.equal(get('short').cutOut,25);
  assert.equal(get('music').start,0);
  assert.equal(at(5,'text').alpha,.5);
  assert.equal(at(106,'text').time,50);
  assert.equal(at(106,'text').tr.scale,1);
  assert.equal(at(166,'text').time,51);
  assert.equal(at(171,'text').tr.scale,1-5/11);
  assert.equal(at(176,'text').visible,true);
  assert.equal(at(177,'text').visible,false);
  assert.equal(at(165,'cue').visible,false);
  assert.equal(at(166,'cue').visible,true);
  assert.equal(at(172,'cue').visible,false);
  assert.equal(build({banner:{out:177},text:{out:40}}).get('text').cutOut,40);
  assert.equal(build({banner:{out:177},text:{timeMode:'source'}}).get('text').cutOut,62);
});
test('shift, parent, manual cue delay and event delta compose exactly once in source and stretched time',()=>{
  const spec={...scene,timing:{duration:300,events:[{id:'click',name:'click',base:20,min:1,max:40}]},
    objects:[node('box',{group:true}),{...cue,parentId:'box',from:20,to:26},{...banner,eventId:'click',parentId:'box'},node('music',{audio:true})]};
  for(const [mode,start] of [['source',36],['stretch',58],['adaptive',36]]){
    const {get,at}=build({box:{shift:8},banner:{shift:5,timeMode:mode,out:124},cue:{shift:1}},spec,{...base,timing:{click:2}});
    assert.equal(get('cue').start,start);
    assert.equal(get('cue').end,start+6);
    assert.equal(at(start-1).time,22);
    assert.ok(at(start-2).time<22);
    assert.equal(get('music').start,0);
  }
});
test('sync markers retain trims, and removing exit falls back to tail alignment',()=>{
  for(const [sync,start] of [['start',20],['end',181],['exit',176],['action',176]]){
    const {get}=build({banner:{shift:10,in:10,out:177},cue:{sync,in:53}});
    assert.equal(get('cue').start,start+2);
  }
  assert.equal(build({banner:{animation:{},out:177},cue:{sync:'exit'}}).get('cue').start,171);
});
test('compressed transitions have a visible peak and finite state, including a one-frame trim',()=>{
  for(const timeMode of ['adaptive','stretch','hold','source','custom']){
    for(const length of [1,2,6,21,62,177]){
      const {at}=build({banner:{timeMode,out:length}});
      const rows=Array.from({length},(_,i)=>at(i));
      assert.ok(rows.some(n=>n.alpha===1&&n.tr.scale===1),timeMode+' '+length);
      assert.ok(rows.every(n=>Object.values(n.motion).every(Number.isFinite)));
      assert.equal(rows.at(-1).motion.remaining,1);
    }
  }
});
test('loop repeats images and sound attacks without allocating cycles, hold and custom have distinct playheads',()=>{
  const {at,get}=build({banner:{out:177,timeMode:'loop'}});
  assert.equal(get('cue').period,62);
  for(const f of [51,113,175]){
    assert.equal(at(f).time,51);assert.equal(at(f,'cue').time,51);
    assert.equal(at(f-1,'cue').visible,false);assert.equal(at(f,'cue').visible,true);
    assert.equal(at(f,'cue').cutOut,Math.min(f+6,177));
    assert.equal(at(f+3).motion.exitProgress,3/11);
  }
  assert.equal(at(177,'cue').visible,false);
  assert.equal(build({banner:{out:177,timeMode:'hold'}}).at(120).time,61);
  const custom=build({banner:{out:177,timeMode:'custom',shift:10}}).at(130);
  assert.equal(custom.time,120);assert.equal(custom.motion.progress,120/176);
});
test('stretch, keyframes and dynamic pivots agree with the sound attack on fractional ratios',()=>{
  const {get,values}=build({banner:{timeMode:'stretch',shift:10,out:177}});
  const f=sourceToFrame(get('banner'),51);
  assert.equal(f,156);assert.equal(get('cue').start,f);
  const next=changePose(values,scene,get('banner'),f,{x:5,ease:'linear'});
  const graph=layerGraph(scene,next);
  assert.equal(graph.nodes.get('banner').keys[0].f,51);
  const row=layerFrame(graph,next,f,[],(n,time)=>[time,40]).nodes.get('banner');
  assert.deepEqual(row.tr.pivot,[56,40]);
});
test('full copy retains local animation, links only its own cue and leaves background music in place',()=>{
  const {values}=build({banner:{out:177},cue:{sync:'exit'}});
  const copy=duplicateLayers(scene,values,['banner'],{full:true});
  const id=copy.ids[0],{graph,get}=build({[id]:{shift:30}},scene,copy.values);
  const sounds=graph.all.filter(n=>n.source==='cue');
  assert.deepEqual(sounds.map(n=>[n.anchorId,n.start]),[['banner',166],[id,196]]);
  assert.equal(get('music').start,0);
  const visual=duplicateLayers(scene,values,['banner']);
  assert.equal(layerGraph(scene,visual.values).all.filter(n=>n.source==='cue').length,1);
});
test('legacy scenes preserve source frames, child bounds and event offsets without opting in',()=>{
  const spec={...scene,animationVersion:undefined};
  const {at,get}=build({banner:{out:177,shift:4}},spec);
  assert.equal(at(106).time,102);assert.equal(at(106).motion,undefined);
  assert.equal(get('text').cutOut,66);assert.equal(get('cue').start,55);
  assert.throws(()=>build({banner:{timeMode:'stretch'}},spec),/迁移/);
});
test('bad animation, cue and mode edits fail before persistence',()=>{
  for(const patch of [{timeMode:'bad'},{timeMode:['loop']},{animation:{enter:{type:'fadeOut',duration:1}}},
    {animation:{exit:{type:'fadeOut',duration:-1}}},{sync:'exit'}])assert.throws(()=>build({banner:patch}),/图层参数|动画参数/);
  assert.throws(()=>build({cue:{timeMode:'loop'}}),/动画参数/);
  assert.throws(()=>build({cue:{sync:'cut'}}),/图层参数/);
});
test('edit simulations and pixel probes do not mutate the manifest or saved edits',()=>{
  const before=JSON.stringify([scene,base]);
  assert.ok(checkEdits(scene,base)>=8);
  const probes=[...frameCases(scene,base)];
  assert.deepEqual(probes.map(c=>c.action),['延长','移时','缩短','完整复制']);
  assert.equal(probes[0].frame,87);
  assert.equal(JSON.stringify([scene,base]),before);
});
function temp(t){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'animation-test-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));return dir;
}
test('JSX/TSX diagnostics follow relative imports and aliases without matching comments or strings',t=>{
  const dir=temp(t);
  fs.writeFileSync(path.join(dir,'art.jsx'),"import './label'; // if(time>60) return null;\nexport default {Title:()=><div>time &gt; 4</div>}");
  fs.writeFileSync(path.join(dir,'label.tsx'),"import {useCurrentFrame as read,interpolate as mix} from '"+legacyEngine+"';\nconst f:number=read();\nif(f>62) console.log('x');\nconst x=mix(f,[0,62],[1,0]);");
  assert.deepEqual(scanAnimation(dir,'art.jsx').map(x=>[x.file,x.line]),[['label.tsx',2],['label.tsx',3],['label.tsx',4]]);
});
test('layer API round trips mode and transition changes through the saved refinement',t=>{
  const dir=temp(t);fs.cpSync(new URL('../starter/',import.meta.url),dir,{recursive:true});
  const {revision}=layerRequest(dir),animation={exit:{type:'fadeOut',duration:10}};
  layerRequest(dir,{revision,operations:[{id:'scene:title',op:'layer',value:{animation,timeMode:'hold',out:44}}],apply:true});
  const r=layerRequest(dir,{frame:39}).rows.find(n=>n.id==='scene:title');
  assert.equal(r.timeMode,'hold');assert.equal(r.alpha,.5);
  assert.deepEqual(readRefinement(dir).values.layers.LayeredScene.edits['scene:title'].animation,animation);
});
test('animation upgrade keeps drawings and refinement bytes but replaces old scripts, lock and packages',async t=>{
  const dir=temp(t),original=path.join(dir,'original'),copy=path.join(dir,'copy');
  fs.cpSync(new URL('../starter/',import.meta.url),original,{recursive:true});
  const name='vidbricks-project.json',spec=JSON.parse(fs.readFileSync(path.join(original,name)));
  delete spec.compositions[0].animationVersion;
  for(const item of spec.compositions[0].objects)delete item.animation;
  fs.writeFileSync(path.join(original,name),JSON.stringify(spec));
  fs.writeFileSync(path.join(original,'package.json'),JSON.stringify({scripts:{preinstall:'exit 1'},dependencies:{'vidbricks':'old',['@'+legacyEngine+'/studio']:'4'}}));
  fs.appendFileSync(path.join(original,'src/components/Ribbon.tsx'),'// custom');
  for(const file of ['.npmrc','package-lock.json'])fs.writeFileSync(path.join(original,file),'old');
  fs.mkdirSync(path.join(original,'src/node_modules'));
  fs.writeFileSync(path.join(original,'public/保留 素材.png'),'user media');
  const opts={stretch:['cards:a'],npm:async(args,cwd,env)=>{
    assert.equal(args[0],'pack');assert.notEqual(cwd,original);
    assert.ok(args.includes('--ignore-scripts'));
    const {name,version}=JSON.parse(fs.readFileSync(path.join(cwd,'package.json')));
    fs.writeFileSync(path.join(env.npm_config_pack_destination,name+'-'+version+'.tgz'),'package');
  }};
  await migrateAnimation(original,copy,opts);
  const out=JSON.parse(fs.readFileSync(path.join(copy,name))).compositions[0];
  const pkg=JSON.parse(fs.readFileSync(path.join(copy,'package.json')));
  assert.deepEqual(Object.keys(pkg.dependencies),['vidbricks']);
  assert.equal(pkg.scripts.preinstall,undefined);
  const lock=JSON.parse(fs.readFileSync(path.join(copy,'package-lock.json')));
  assert(!Object.keys(lock.packages).some(k=>engineFolder.test(k)));
  for(const file of ['.npmrc','node_modules','src/node_modules'])assert(!fs.existsSync(path.join(copy,file)));
  assert.equal(fs.readFileSync(path.join(copy,'public/保留 素材.png'),'utf8'),'user media');
  assert.equal(out.defaultTimeMode,'source');
  assert.equal(out.objects.find(n=>n.id==='cards:a').timeMode,'stretch');
  assert.equal(fs.readFileSync(path.join(original,name),'utf8'),JSON.stringify(spec));
  for(const file of ['src/components/Ribbon.tsx','src/art.tsx','vidbricks-refine.json'])
    assert.deepEqual(fs.readFileSync(path.join(copy,file)),fs.readFileSync(path.join(original,file)));
  await assert.rejects(()=>migrateAnimation(original,copy,opts),/目录/);
  await assert.rejects(()=>migrateAnimation(original,path.join(original,'child'),opts),/目录/);
});

test('a compressed middle action and its sound reach the same source frame',()=>{
  const spec={...scene,objects:[banner,{...cue,from:39,to:43}]};
  const {at,get}=build({banner:{out:35}},spec);
  const f=get('cue').start;
  assert.ok(f>10&&f<24);
  assert.ok(at(f).time>=39&&at(f-1).time<39);
  assert.equal(at(f,'cue').visible,true);
});
test('an entrance cue remains audible during fade-in and honors manual group volume',()=>{
  const spec={...scene,objects:[banner,{...cue,parentId:'banner',sync:'start'}]};
  const {at}=build({banner:{opacity:40}},spec);
  assert.equal(at(0).visible,false);
  assert.equal(at(0,'cue').alpha,.4);
  assert.equal(at(0,'cue').visible,true);
});

test('a child probe extends its parent and renders just that child',()=>{
  const probes=[...frameCases(scene,base,'text')];
  const extension=probes.find(c=>c.action==='延长');
  assert.equal(extension.only,'text');
  assert.equal(extension.values.layers.Demo.edits.banner.out,124);
  assert.equal(extension.frame,87);
});
test('custom clock metadata on a legacy source is not interpreted as an animation clock',()=>{
  const old={...scene,animationVersion:undefined,objects:[node('custom',{clock:{count:10}})]};
  const sample=build({},old).at(12,'custom');
  assert.equal(sample.time,12);assert.equal(sample.clock.count,10);assert.equal(sample.motion,undefined);
});

test('custom timed audio maps to the same action as AgentSfx without changing legacy event behavior',()=>{
  const spec={...scene,objects:[banner,{...cue,component:'UserSound'}]};
  const edits={banner:{timeMode:'stretch',out:124}};
  assert.equal(build(edits,spec).get('cue').start,102);
  assert.equal(build({}, {...spec,defaultTimeMode:'source'}).get('cue').start,51);
  assert.equal(build({}, {...spec,animationVersion:undefined}).get('cue').start,51);
});
