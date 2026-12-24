import {test} from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {PNG} from 'pngjs';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {InMemoryTransport} from '@modelcontextprotocol/sdk/inMemory.js';
import {fixture} from './creation-case.mjs';
import {prepare} from '../host.mjs';
import {deliver} from '../delivery.mjs';
import {observe} from '../../src/agent-observe.mjs';
import {withObservationChannel,requestObservation} from '../../test/legacy/observation-channel.mjs';
import {makeMcpServer} from '../../src/mcp.mjs';
import {liveProduction} from '../../src/live-production.mjs';
import {saveJson} from '../../src/files.mjs';
import register from '../../test/legacy/studio-generation-tools.mjs';
import {completeSound,automaticSound} from '../video-sound.mjs';
import {intent} from '../src/editor/intent.mjs';
import {casualAd} from '../src/game-creative.mjs';
import {generationPrompt} from '../../test/legacy/generation-prompt.mjs';
import {agentContract} from '../../src/video-guide.mjs';

const picture=(output,i=1)=>PNG.sync.read(Buffer.from(output.content[i].data,'base64'));
const ball={kind:'ellipse',id:'orb',pivot:[120,150],size:[80,80],color:'#ed4600'};
function setup(t,enter=false){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'vb-parity-'));
  const previous=process.cwd();
  t.after(()=>{
    // Windows holds the current directory open until we leave it.
    if(enter)process.chdir(previous);
    fs.rmSync(root,{recursive:true,force:true,maxRetries:3});
  });
  const body=fixture(root);
  body.doc.manifest.compositions[0].timing.events=[];
  saveJson(path.join(root,'vidbricks-project.json'),body.doc.manifest);
  if(enter)process.chdir(root);
  return {root,...body,signal:AbortSignal.timeout(240000)};
}
test('真实倒序与重复帧在写入回执和编译时定位，保留原始轨道供模型修复',async t=>{
  const {root,id,settings,signal}=setup(t,true);
  const tools=new Map(),config={id,settings:{...settings,seconds:59},files:[]};
  register({registerTool:tool=>tools.set(tool.name,tool)});
  const call=(name,args)=>tools.get(name).execute('test',args,signal);
  saveJson('.studio.json',config);
  assert.equal((await call('ls',{directory:'drawings'})).content[0].text,'');
  const keys=[610,622,630,616,630,700,708].map((f,i)=>({f,x:i}));
  const object={...ball,id:'t-2-0',from:610,to:709,keys};
  const answer=await call('video_compute',{mode:'append',expression:JSON.stringify([object])});
  const {written,diagnostics}=JSON.parse(answer.content[0].text);
  assert.deepEqual(written,['scene.json']);
  assert.equal(diagnostics[0].field,'keys[3].f');
  assert.match(diagnostics[0].fix,/616.*630.*video_patch/);
  const read=()=>JSON.parse(fs.readFileSync('scene.json','utf8'));
  assert.deepEqual(read().objects[0].keys,keys);
  const mixed=await call('video_context',{id:object.id,fields:['keys','from','to','motion']});
  assert.deepEqual(JSON.parse(mixed.content[0].text),{keys,from:610,to:709,motion:null});
  await assert.rejects(call('video_context',{id:object.id,fields:['keys','__proto__']}));
  const {compileScene}=await import('../agent-scene.mjs');
  assert.throws(()=>compileScene(read(),config),e=>e.issue?.object==='t-2-0'&&e.issue?.frame===616);
  const patch=keys=>call('video_patch',{patches:[{id:'t-2-0',changes:{keys}}]});
  const dup=await patch([...keys].sort((a,b)=>a.f-b.f));
  assert.match(dup.details.diagnostics[0].fix,/630.*重复/);
  const updated=await patch(keys.filter((_,i)=>i!==3&&i!==4));
  assert.equal(updated.details.diagnostics,undefined);
  assert.equal(compileScene(read(),config).scene.objects[0].keys.length,5);
});

test('App 工具按任意时刻、区间、裁剪与事件查看最新工作稿，读取不等于验收',async t=>{
  const {root,id,media,settings,signal}=setup(t,true);
  const tools=new Map();
  register({registerTool:tool=>tools.set(tool.name,tool)});
  const call=(name,args)=>tools.get(name).execute('test',args,signal);
  saveJson('.studio.json',{id,settings:{...settings,seconds:4},files:media.filter(f=>!f.path.endsWith('1.svg'))});
  const program={objects:[{...ball,from:98},{kind:'audio',id:'cue',path:'hit.wav',from:99}],
    events:[{id:'hit',name:'hit',base:99,min:99,max:99}],checks:[{id:'invalid'}]};
  saveJson('scene.json',program);
  const task=JSON.parse((await call('video_task',{})).content[0].text);
  assert.equal(task.capabilities.surface,'studio');
  assert.match(task.capabilities.drawingClock,/motion.localFrame/);
  const read=args=>call('video_frames',args);
  const result=await read({event:'hit',offsets:[-2,-1,6],crop:{x:60,y:90,width:120,height:120},maxEdge:60});
  assert.deepEqual(result.details.frames.map(f=>f.frame),[97,98,105]);
  const {selectionPreview}=await import('../../test/legacy/selection-preview.mjs');
  assert.equal(selectionPreview(result),undefined);
  const batch=await call('video_pick',{source:'draft',frames:[98,97,98]});
  const sheet=selectionPreview(batch);
  assert.deepEqual(sheet.frames,[98,97,98]);
  const png=PNG.sync.read(Buffer.from(sheet.image,'base64'));
  assert.equal(png.width,840);
  const tile=x=>{
    const out=new PNG({width:280,height:png.height});
    PNG.bitblt(png,out,x*280,0,280,png.height,0,0);
    return out.data;
  };
  assert.notDeepEqual(tile(0),tile(1));
  assert.deepEqual(tile(0),tile(2));
  assert.equal(picture(result).width,60);
  const {areaPreview}=await import('../creation-evidence.mjs');
  const box={x:60,y:90,width:119,height:101};
  const original=picture(await read({frames:[98],crop:box}));
  const small=picture(await read({frames:[98],crop:box,maxEdge:51}));
  assert.deepEqual([small.width,small.height],[51,43]);
  assert.deepEqual(small.data,areaPreview(original,51,43));
  assert.notDeepEqual(picture(result).data,picture(result,2).data);
  const first=await read({layer:'orb',seconds:[3.5]});
  await call('video_patch',{patches:[{id:'orb',changes:{pivot:[340,180]}}]});
  const second=await read({layer:'orb',frames:[105]});
  assert.notEqual(first.details.revision,second.details.revision);
  assert.notDeepEqual(picture(first).data,picture(second).data);
  assert.equal((await read({layer:'orb',frames:[105]})).content[1].data,second.content[1].data);
  const page=await read({from:0,to:120,step:9,maxEdge:32,limit:8});
  assert.equal(page.details.next,8);
  assert.deepEqual((await read({from:0,to:120,step:9,maxEdge:32,offset:page.details.next})).details.frames.map(f=>f.frame),[72,81,90,99,108,117]);
  const mix=await call('video_audio',{layer:'cue',from:98,to:102});
  assert.equal(mix.details.levels[0][1],0);
  assert(mix.details.levels[1][1]>0);
  assert.equal((await read({asset:'gel-0.svg'})).content[1].type,'image');
  await assert.rejects(read({asset:'gel-1.svg'}),/授权/);
  await assert.rejects(read({frames:[120]}),/超出/);
  await assert.rejects(read({layer:'unknown'}),/找不到图层/);
  program.objects[1]={kind:'audio',id:'unfinished',sound:{kind:'sfx',tracks:'pending'}};
  saveJson('scene.json',program);
  assert.equal((await read({frames:[105]})).content[1].type,'image');
  assert.equal(fs.existsSync('.inspected.json'),false);
});
test('521 层草稿可补看概览漏掉的三帧闪现和改过的片尾，预览不写验收回执',async t=>{
  const {root,id,media,settings,signal}=setup(t);
  saveJson(path.join(root,'.studio.json'),{id,settings,files:media});
  const objects=Array.from({length:519},(_,i)=>({...ball,id:'sku-'+i,
    pivot:[12+i%36*12,12+Math.floor(i/36)*12],size:[8,8]}));
  objects.push({...ball,id:'flash',from:34,to:37},{...ball,id:'ending',from:60,to:90});
  const save=()=>saveJson(path.join(root,'scene.json'),{objects});
  const read=frames=>observe(root,'video_frames',{frames,maxEdge:240},signal,{studio:true});
  save();
  const overview=await read(undefined);
  assert.deepEqual(overview.details.frames.map(row=>row.frame),[0,45,89]);
  const sample=await read([33,34,35,36,37]);
  const pixels=sample.content.slice(1).map(block=>block.data);
  assert.equal(pixels[0],pixels[4]);
  for(const data of pixels.slice(1,4))assert.notEqual(data,pixels[0]);
  objects.at(-1).color='#0066ff';
  save();
  const latest=await read([0,89]);
  assert.notEqual(latest.details.revision,overview.details.revision);
  assert.equal(latest.content[1].data,overview.content[1].data);
  assert.notEqual(latest.content[2].data,overview.content[3].data);
  assert.equal(fs.existsSync(path.join(root,'.inspected.json')),false);
});
test('工程 MCP 和 CLI 读取同稿，批量计算、暂存、真渲染、视频回读和音频片段',async t=>{
  const {root,signal}=setup(t);
  const [a,b]=InMemoryTransport.createLinkedPair();
  const client=new Client({name:'fixture',version:'1'}),server=makeMcpServer(root);
  await server.connect(b);await client.connect(a);
  t.after(async()=>{await client.close();await server.close();});
  const call=async(name,args={})=>{
    const result=await client.callTool({name,arguments:args});
    assert(!result.isError,name+' '+result.content[0].text.slice(0,320));
    return result;
  };
  const data=async(...args)=>JSON.parse((await call(...args)).content[0].text);
  const task=await data('video_task');
  assert.equal(task.objects,1);
  assert.equal(task.capabilities.surface,'project');
  assert.match(task.capabilities.check,/render:true/);
  const inventory=await data('video_compute',{mode:'inspect',
    expression:"scene.objects.filter(o=>o.id.indexOf('missing-')!==0).map(o=>[o.id.slice(0,2),o.absent.at(0).f,o.keys?.at(-1)?.f??null])"});
  assert.equal(inventory[0][1],null);
  assert.equal(inventory[0][0].length,2);
  const base=await call('video_frames',{frames:[20]});
  const selected=await call('video_pick',{source:'draft',frames:[20]});
  assert.equal(selected.content[1].data,base.content[1].data);
  const ledger=await data('video_task',{section:'evidence'});
  assert.equal(ledger.counts.repeatFrames,1);
  const bin=fileURLToPath(new URL('../../bin.mjs',import.meta.url));
  const cli=JSON.parse(execFileSync(process.execPath,[bin,'frames','{"frames":[20]}'],{cwd:root,maxBuffer:4000000}));
  assert.equal(cli.content[1].data,base.content[1].data);
  const quick=JSON.parse(execFileSync(process.execPath,[bin,'pick','{"source":"draft","frames":[20]}'],{cwd:root,maxBuffer:4000000}));
  assert.equal(quick.content[1].data,selected.content[1].data);
  await call('video_append',{objects:[ball]});
  const first=await call('video_frames',{frames:[20]});
  assert.notEqual(base.content[1].data,first.content[1].data);
  const {revision}=await data('video_task');
  assert.deepEqual(await data('video_compute',{revision,mode:'inspect',expression:
    '[...scene.objects.filter(x=>x.tap==null).map(x=>x.tap??1),Math.max(...[2,3]),[1,2].reduce((s,n)=>s+n,0)]'}),[1,1,3,3]);
  await call('video_compute',{mode:'patch',expression:'({patches:[{id:"orb",changes:{keys:[{f:0,x:0,y:0,opacity:100,ease:"linear",scale:100},{f:89,x:300,y:0,opacity:100,ease:"linear",scale:100}]}}]})'});
  assert.equal((await data('video_context',{id:'orb',fields:['keys'],from:0,to:40})).keys.length,1);
  for(const expression of ['scene.constructor','process.env','scene.objects.map(x=>x.constructor)'])
    assert((await client.callTool({name:'video_compute',arguments:{mode:'inspect',expression}})).isError);
  assert((await client.callTool({name:'video_patch',arguments:{revision,patches:[{id:'orb',changes:{opacity:0}}]}})).isError);
  assert.equal((await call('video_check',{render:true})).content[1].type,'image');
  const disk=()=>JSON.parse(fs.readFileSync(path.join(root,'vidbricks-project.json'))).compositions[0].objects;
  assert.equal(disk().length,1);
  await call('video_proposal');await call('video_apply');
  assert.equal(disk().length,2);
  await deliver(await prepare({directory:root,mode:'export'}),path.join(root,'public','sample.mp4'));
  const asset='sample.mp4';
  const clip=await call('video_frames',{asset,frames:[80,1,80]});
  const jpeg=await observe(root,'video_pick',{source:asset,frames:[80,1,80]},signal);
  const {selectionPreview}=await import('../../test/legacy/selection-preview.mjs');
  assert.equal(jpeg.content[1].mimeType,'image/jpeg');
  assert.equal(clip.content[1].mimeType,'image/png');
  assert.ok(!jpeg.content[0].text.includes('previewSheet'));
  assert.deepEqual(selectionPreview(jpeg,true).frames,[80,1,80]);
  assert.notEqual(selectionPreview(jpeg,true).image,jpeg.content[1].data);
  assert.equal(JSON.parse(clip.content[0].text).clock,'presentation');
  const {mediaClock}=await import('../media-clock.mjs');
  const padded=mediaClock(fs.readFileSync(path.join(root,'public',asset)),3.072);
  assert.equal(padded.length,90);
  assert.equal(padded.duration,3);
  const alternate=await call('video_frames',{asset,frames:[40],fps:15});
  assert.equal(clip.content[1].data,alternate.content[1].data);
  assert.notEqual(clip.content[1].data,clip.content[2].data);
  assert.equal(clip.content[1].data,clip.content[3].data);
  const segment=await observe(root,'video_audio',{asset:'hit.wav',wav:true,from:0,to:3},signal,{allowAudio:true});
  assert.equal(segment.content[1].mimeType,'audio/wav');
  await call('video_begin',{prompt:'参考示例，制作两个可独立编辑的圆',references:[asset]});
  await call('video_compute',{mode:'replace',expression:'({objects:[{kind:"ellipse",id:"piece-{i}",repeat:2,size:[80,80],pivot:["120+i*140",150],color:"#ed4600"}]})'});
  const unread=await client.callTool({name:'video_verify',arguments:{}});
  assert(!unread.isError);
  const pending=JSON.parse(unread.content[0].text);
  assert.equal(pending.delivery.status,'unverified');
  assert.equal(pending.referenceEvidence[0].source,'unverified');
  assert.match(pending.next,/video_pick.*references/);
  await call('video_pick',{source:asset,frames:[75,2]});
  const verified=await data('video_verify');
  assert.equal(verified.observations.referenced[0].evidence,'pixels');
  assert.equal(verified.observations.referenced[0].analysis,'none');
  assert.deepEqual(verified.validation.instances.map(x=>x.id).sort(),['piece-0','piece-1']);
  assert.notEqual(disk()[0].id,'piece-0');
  fs.appendFileSync(path.join(root,'public',asset),'new version');
  const changed=await client.callTool({name:'video_verify',arguments:{}});
  assert(!changed.isError);
  const stale=JSON.parse(changed.content[0].text);
  assert.equal(stale.delivery.status,'unverified');
  assert.equal(stale.referenceEvidence[0].source,'unverified');
  assert.notEqual(stale.observations.referenced[0].evidence,'pixels');
  assert.notEqual(stale.referenceEvidence[0].revision,verified.referenceEvidence[0].revision);
  assert.match(stale.next,/video_pick.*references/);
  assert(segment.details.levels.some(row=>row[1]>0));
  const end=await observe(root,'video_audio',{asset:'hit.wav',from:0,to:500},signal);
  assert.equal(end.details.truncated,true);
  assert.equal(end.details.requestedTo,500);
  assert.equal(end.details.availableTo,end.details.to);
  assert.equal(end.details.next,undefined);
  await assert.rejects(observe(root,'video_audio',{asset:'hit.wav',from:end.details.to},signal),/音频区间越界/);
});
test('窗口提案在预览确认前只存在内存，拒绝过期、锁定和未预览的覆盖',async t=>{
  const {root,doc,id}=setup(t);
  const w={},snap={...doc,composition:id,generation:1,production:true};
  let applied;
  const call=(method,args={})=>liveProduction(root,w,snap,{method,...args},async msg=>{applied=msg;return {applied:true};});
  assert.equal(JSON.parse((await call('video_task')).content[0].text).capabilities.surface,'window');
  await assert.rejects(liveProduction(root,w,snap,{method:'video_check',render:true},null,AbortSignal.abort()),{name:'AbortError'});
  const frame=()=>call('video_frames',{frames:[13]});
  const before=await frame();
  const picked=await call('video_pick',{source:'draft',frames:[13]});
  assert.equal(picked.content[1].data,before.content[1].data);
  assert.equal(JSON.parse((await call('video_task',{section:'evidence'})).content[0].text).counts.repeatFrames,1);
  const {details}=await call('video_append',{objects:[ball]});
  assert.notEqual((await frame()).content[1].data,before.content[1].data);
  await assert.rejects(call('video_apply',{revision:details.revision}),/预览/);
  await call('video_proposal');
  snap.generation++;
  await assert.rejects(call('video_apply',{revision:details.revision}),/失效/);
  assert.equal(applied,undefined);
  await call('video_append',{objects:[ball]});
  const proposal=await call('video_proposal');
  await call('video_apply',proposal.details);
  assert.equal(applied.manifest.compositions[0].objects.at(-1).id,'orb');
  assert.equal(doc.manifest.compositions[0].objects.length,1);
  const protectedLayer=doc.manifest.compositions[0].objects[0];
  protectedLayer.locked=true;
  // A locked background must survive unrelated append and patch operations.
  await call('video_append',{objects:[ball]});
  await call('video_patch',{patches:[{id:'orb',changes:{opacity:75}}]});
  const beforeConflict=w.stage.revision;
  await assert.rejects(call('video_patch',{patches:[{id:protectedLayer.id,changes:{name:'越权改名'}}]}),/锁定/);
  assert.equal(w.stage.revision,beforeConflict);
  assert.deepEqual(w.stage.manifest.compositions[0].objects[0],protectedLayer);
  assert.equal(w.stage.manifest.compositions[0].objects.at(-1).opacity,75);
});
test('受限复核通道仅能读取宿主允许的结果，退出后关闭',async t=>{
  const {root,signal}=setup(t);
  const old=process.env.VIDBRICKS_OBSERVE;
  try{
    await withObservationChannel((name,args,stop)=>observe(root,name,args,stop),signal,async channel=>{
      process.env.VIDBRICKS_OBSERVE=channel;
      const result=await requestObservation('video_frames',{frames:[37]},signal);
      assert.equal(result.details.frames[0].frame,37);
      await assert.rejects(requestObservation('video_write',{},signal),/未知/);
    });
    await assert.rejects(requestObservation('video_frames',{frames:[37]},signal));
  }finally{if(old===undefined)delete process.env.VIDBRICKS_OBSERVE;else process.env.VIDBRICKS_OBSERVE=old;}
});
test('广告路由、分段静音、最后一次消除与自主配乐',()=>{
  assert.equal(intent('请生成一个展示产品的视频？'),'generate');
  assert(!casualAd('参考麻将视频换皮，保留结尾和转场'));
  assert(generationPrompt('产品演示').includes(agentContract()));
  const config={casualAd:true,brief:'开头3秒静音，仅在最后一次消除加音效，不要配乐',settings:{fps:30,seconds:6},files:[]};
  const program={objects:[ball],events:[10,102,134,150].map((base,i)=>({base,id:'e'+i,name:i===3?'结束':'消除'}))};
  assert.equal(automaticSound(program,'制作消除游戏广告'),false);
  assert.equal(automaticSound({soundtrack:'authored',objects:[{kind:'audio',path:'mix.wav'}]},'制作消除广告',true),false);
  assert.equal(automaticSound(program,'制作消除游戏广告，不要自动配乐'),false);
  assert.equal(automaticSound(program,'制作消除游戏广告，自动补声'),true);
  const result=completeSound(program,config);
  assert.deepEqual(result.objects.filter(r=>r.kind==='audio').map(r=>r.from),[134]);
  const authored={...program,objects:[...program.objects,{id:'mix',kind:'audio',path:'mix.wav'}],soundtrack:'authored'};
  assert.deepEqual(completeSound(authored,config),authored);
});
test('显式编排可以补齐配乐与音效，纯画面要求不自动补声',()=>{
  const program={objects:[{id:'title',kind:'text',text:'产品',motion:{x:'40*t'}}]};
  assert.equal(automaticSound(program,'制作一条产品演示视频'),false);
  const filled=completeSound(program,{brief:'制作一条产品演示视频',settings:{fps:30,seconds:3},files:[]});
  assert(filled.objects.some(row=>row.name==='背景音乐'));
  assert(filled.objects.some(row=>row.role==='sfx'));
  assert.equal(completeSound(program,{brief:'制作一条产品演示视频，整片静音',settings:{fps:30,seconds:3},files:[]}).objects.length,1);
});
test('13 个参考视频均可纳入场景，缺失分析定位到对应素材',async()=>{
  const {compileScene}=await import('../agent-scene.mjs');
  const files=Array.from({length:13},(_,i)=>({path:i+'.mp4',kind:'video',reference:true}));
  const config={id:'A',settings:{width:640,height:360,seconds:4,fps:30},brief:'商品图',files};
  const references=files.map(({path})=>({path,composition:'居中',motion:'移动',rhythm:'逐拍'}));
  const program={objects:[ball],references};
  assert.equal(compileScene(program,config).scene.objects[0].id,'orb');
  references.pop();
  assert.throws(()=>compileScene(program,config),/12\.mp4/);
});
test('独立复核查阅默认拼图外的当前帧，分层和显式编排的声音保持可编辑',async t=>{
  const {studioAgent}=await import('../../test/legacy/runtime/studio-agent.mjs');
  const {root,media,signal,...body}=setup(t);
  let seen=false;
  const activity=[];
  const plan=await studioAgent({directory:root,state:{job:body.doc,registry:new Map()},signal,report:e=>activity.push(e),
    invoke:async args=>{
      if(args.studio){
        assert(args.prompt.includes(agentContract()));
        args.report({phase:'request',supportsImages:true});
        return JSON.stringify({objects:[{...ball,motion:{x:'200*t'}},{id:'price',kind:'text',text:'SKU'}]});
      }
      assert(args.audit);
      args.onProgress('video_frames');
      const read=await args.observe('video_frames',{frames:[37],crop:{x:30,y:30,width:180,height:180}},signal);
      assert.equal(read.details.frames[0].frame,37);
      assert.equal(read.content[1].type,'image');
      seen=true;
      return '{"pass":true}';
    }},{...body,prompt:'生成移动的小球和价格，单独分层',newVideo:true,autoSound:true},media,{});
  assert(seen);
  assert.deepEqual(plan.scene.objects.slice(0,2).map(o=>o.id),['orb','price']);
  assert(plan.scene.objects.some(o=>o.audio),'开启自动编排后应保留音频层');
  assert.deepEqual(plan.report.croppedFrames,[37]);
  assert.deepEqual(plan.report.observedFrames,[]);
  assert(activity.some(e=>e.phase==='tool'&&e.tool==='video_frames'));
});

test('实际事件脱敏回放，155 次调用、6 种歧义、98 次失败和 20 张重复附件',async()=>{
  const {samples,calls}=JSON.parse(fs.readFileSync(new URL('fixtures/agent-incident.json',import.meta.url)));
  const {observationQuery,observationTools}=await import('../../src/agent-observe.mjs');
  const {toolGuard}=await import('../../test/legacy/tool-guard.mjs');
  const {evidenceLedger}=await import('../../src/agent-feedback.mjs');
  const {modelUsage}=await import('../../src/model-usage.mjs');
  const ledger=evidenceLedger(),guard=toolGuard(),meter=modelUsage();
  let stopped,requests=0;
  const image={type:'image',data:'AA=='};
  const attempt=meter.wrap(async({onModelEvent})=>{
    for(const [toolName,code,n] of calls){
      const args=samples.find(s=>s.id===code)?.arguments;
      if(args){
        requests++;
        assert.throws(()=>observationQuery(toolName,observationTools[toolName].schema.parse(args)),e=>{
          assert.match(e.message,/FRAME_SELECTOR_CONFLICT/);
          assert(e.message.includes(JSON.stringify(args.frames.slice(0,12))));
          return true;
        });
      }
      const event={type:'tool_execution_end',args,toolName,isError:!!args||code==='error',
        result:{content:args?[{type:'text',text:'FRAME_SELECTOR_CONFLICT'}]:Array(n).fill(image),
          details:toolName==='video_audio'?{levels:[[1]]}:{}}};
      if(guard(event)?.stop)stopped??=requests;
      ledger.observe(event);onModelEvent(event);
    }
  });
  await attempt({images:Array(3).fill(image),prompt:''});
  assert.equal(calls.length,155);
  for(const s of samples)assert.equal(calls.filter(r=>r[1]===s.id).length,s.count);
  assert.equal(stopped,4);
  const {evidence}=meter.snapshot();
  assert.deepEqual(evidence,{initialImages:3,...ledger.counts});
  assert.equal(evidence.frameRequests,98);
  assert.equal(evidence.frameErrors,98);
  assert.equal(evidence.uniqueFrames,0);
  assert.equal(evidence.thumbnails,20);
  assert.equal(evidence.sheets,1);
  assert.equal(evidence.measurements,5);
  for(const revision of ['one','one','two']){
    const event={type:'tool_execution_end',toolName:'video_pick',result:{content:[image],details:{revision,frames:[{frame:1765,seconds:58.83}]}}};
    assert(!guard(event));ledger.observe(event);
  }
  assert.equal(ledger.counts.uniqueFrames,2);
  assert.equal(ledger.counts.repeatFrames,1);
  assert.equal(guard({type:'tool_execution_end',toolName:'video_frames',isError:true,result:{content:[{type:'text',text:'FRAME_SELECTOR_CONFLICT'}]}}).n,1);
});

test('无参考分析可以看连续片段，静态素材网格和失联参考不能通过玩法验收',async t=>{
  const {root,id,settings,signal}=setup(t);
  const {checkWorkspace}=await import('../agent-review.mjs');
  const config={id,settings,brief:'参考这个素材的玩法',files:[{path:'unavailable.mp4',kind:'video',reference:true}]};
  const set=(name,data)=>saveJson(path.join(root,name),data);
  set('.studio.json',config);
  const objects=Array.from({length:24},(_,i)=>({...ball,id:'ball-'+i,pivot:[40+90*(i%6),42+80*Math.floor(i/6)]}));
  set('scene.json',{objects});
  const preview=await checkWorkspace(root,signal,1);
  assert.equal(preview.details.status,'preview');
  assert(!fs.existsSync(path.join(root,'.inspected.json')));
  await assert.rejects(checkWorkspace(root,signal,2),/镜头序号/);
  await assert.rejects(checkWorkspace(root,signal),/分析引用视频/);
  set('scene.json',{objects,references:[{path:'unavailable.mp4',composition:'x',motion:'x',rhythm:'x'}]});
  await assert.rejects(checkWorkspace(root,signal),/动作/);
  set('.studio.json',{...config,brief:'静态画面'});
  await assert.rejects(checkWorkspace(root,signal),/参考原件不可用/);
  set('.studio.json',{...config,files:[],brief:'参考玩法，只要静态示意图'});
  set('scene.json',{objects});
  assert.equal((await checkWorkspace(root,signal)).details.changed,false);
});

test('按原话标注参考用途，区分缩略图、原片回执和作品绑定，不强制复用',async()=>{
  const {mediaRole,productionEvidence}=await import('../production-evidence.mjs');
  const {evidenceLedger}=await import('../../src/agent-feedback.mjs');
  const brief='参考这个素材的玩法@【素材 · one.mp4】 ，上面的槽位是鱼缸的样式@【素材 · tank.png】 ，英语、时长59s，需要加上ending页，参考@【素材 · two.mp4】';
  const files=['one.mp4','tank.png','two.mp4','required.png','ending.mp4'].map((path,i)=>{
    const f={path,reference:i<3,required:i===3,image:i===2?3:undefined};
    return {...f,role:mediaRole(f,brief)};
  });
  assert.deepEqual(files.map(f=>f.role),['gameplay','style','ending','required','optional']);
  const ledger=evidenceLedger();
  ledger.observe({type:'tool_execution_end',toolName:'video_pick',result:{
    content:[{type:'image',data:'AA=='}],details:{asset:'one.mp4',revision:'a',frames:[{frame:42,seconds:1.4}]}}});
  const evidence=productionEvidence(files,{references:[{path:'two.mp4'}]},{assets:['tank.png','required.png']},ledger);
  assert.deepEqual(evidence.referenced.map(f=>[f.role,f.evidence,f.used]),[
    ['gameplay','pixels',false],['style','unseen',true],['ending','thumbnail',false],['required','unseen',true]]);
  assert.equal(evidence.referenced[2].analysis,'incomplete');
});

test('59 秒任务可逐层换字母、替换槽位图并核对动作前后与片尾，观察不改写原稿',async t=>{
  const {root,id,media,signal}=setup(t);
  const {checkWorkspace}=await import('../agent-review.mjs');
  const config={id,settings:{width:360,height:640,seconds:59,fps:30},files:media,brief:'参考玩法，字母和长方形泡泡独立可调，结尾是英文下载页'};
  saveJson(path.join(root,'.studio.json'),config);
  const target=path.join(root,'scene.json');
  const program={objects:[
    {kind:'image',id:'tank',path:'gel-0.svg',pivot:[180,90],size:[200,100]},
    {kind:'group',id:'piece',pivot:[180,340],keys:[{f:0,y:0},{f:30,y:-250}],to:1500},
    {kind:'rectangle',id:'bubble',size:[88,110],parentId:'piece',color:'#36cafe',pivot:[180,340],to:1500},
    {kind:'text',id:'letter',text:'A',size:[64,80],parentId:'piece',pivot:[180,340],to:1500},
    {kind:'text',id:'cta',from:1500,text:'Download',pivot:[180,480],size:[300,80]}
  ],editableSets:['bubble','letter','tank'].map(name=>({name,count:1,ids:[name]}))};
  saveJson(target,program);
  const read=async frames=>(await observe(root,'video_pick',{source:'draft',frames},signal,{studio:true})).content.slice(1).map(b=>b.data);
  const frames=[0,15,30,1765];
  const first=await read(frames);
  assert.equal(new Set(first).size,4);
  program.objects[3].text='B';saveJson(target,program);
  const second=await read(frames);
  assert.notEqual(first[0],second[0]);
  assert.equal(first[3],second[3]);
  program.objects[0].path='gel-1.svg';saveJson(target,program);
  const third=await read(frames);
  assert.notEqual(second[3],third[3]);
  assert.deepEqual(JSON.parse(fs.readFileSync(target)),program);
  const result=await checkWorkspace(root,signal);
  assert.equal(result.details.changed,true);
  assert.deepEqual(result.details.validation.instances.map(x=>x.id).sort(),['bubble','letter','tank']);
  assert.deepEqual(result.details.assets,['gel-1.svg']);
});
