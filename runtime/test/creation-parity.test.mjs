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
import {withObservationChannel,requestObservation} from '../../src/observation-channel.mjs';
import {makeMcpServer} from '../../src/mcp.mjs';
import {liveProduction} from '../../src/live-production.mjs';
import {saveJson} from '../../src/files.mjs';
import register from '../../src/studio-generation-tools.mjs';
import {completeSound,automaticSound} from '../video-sound.mjs';
import {intent} from '../src/editor/intent.mjs';
import {casualAd} from '../src/game-creative.mjs';
import {agentContract,generationPrompt} from '../../src/video-guide.mjs';

const picture=(output,i=1)=>PNG.sync.read(Buffer.from(output.content[i].data,'base64'));
const ball={kind:'ellipse',id:'orb',pivot:[120,150],size:[80,80],color:'#ed4600'};
function setup(t){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'vb-parity-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const body=fixture(root);
  body.doc.manifest.compositions[0].timing.events=[];
  saveJson(path.join(root,'vidbricks-project.json'),body.doc.manifest);
  return {root,...body,signal:AbortSignal.timeout(90000)};
}
test('App 工具按任意时刻、区间、裁剪与事件查看最新工作稿，读取不等于验收',async t=>{
  const {root,id,media,settings,signal}=setup(t);
  const previous=process.cwd();
  process.chdir(root);
  t.after(()=>process.chdir(previous));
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
  assert.equal(picture(result).width,60);
  assert.notDeepEqual(picture(result).data,picture(result,2).data);
  const first=await read({layer:'orb',seconds:[3.5]});
  await call('video_patch',{patches:[{id:'orb',changes:{pivot:[340,180]}}]});
  const second=await read({layer:'orb',frames:[105]});
  assert.notEqual(first.details.revision,second.details.revision);
  assert.notDeepEqual(picture(first).data,picture(second).data);
  assert.equal((await read({layer:'orb',frames:[105]})).content[1].data,second.content[1].data);
  const page=await read({from:0,to:120,step:9,maxEdge:32});
  assert.equal(page.details.next,12);
  assert.deepEqual((await read({from:0,to:120,step:9,maxEdge:32,offset:12})).details.frames.map(f=>f.frame),[108,117]);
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
  const base=await call('video_frames',{frames:[20]});
  const bin=fileURLToPath(new URL('../../bin.mjs',import.meta.url));
  const cli=JSON.parse(execFileSync(process.execPath,[bin,'frames','{"frames":[20]}'],{cwd:root,maxBuffer:4000000}));
  assert.equal(cli.content[1].data,base.content[1].data);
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
  assert.equal(JSON.parse(clip.content[0].text).clock,'presentation');
  const alternate=await call('video_frames',{asset,frames:[40],fps:15});
  assert.equal(clip.content[1].data,alternate.content[1].data);
  assert.notEqual(clip.content[1].data,clip.content[2].data);
  assert.equal(clip.content[1].data,clip.content[3].data);
  const segment=await observe(root,'video_audio',{asset:'hit.wav',wav:true,from:0,to:3},signal,{allowAudio:true});
  assert.equal(segment.content[1].mimeType,'audio/wav');
  assert(segment.details.levels.some(row=>row[1]>0));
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
  doc.manifest.compositions[0].objects[0].locked=true;
  await assert.rejects(call('video_append',{objects:[ball]}),/锁定/);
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
  assert.equal(automaticSound(program,'制作消除广告'),false);
  assert.equal(automaticSound({soundtrack:'authored'},'制作消除广告',true),false);
  assert.equal(automaticSound(program,'制作消除广告，不要自动配乐'),false);
  assert.equal(automaticSound(program,'制作消除广告，自动补声'),true);
  const result=completeSound(program,config);
  assert.deepEqual(result.objects.filter(r=>r.kind==='audio').map(r=>r.from),[134]);
  const authored={...program,soundtrack:'authored'};
  assert.deepEqual(completeSound(authored,config),authored);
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
test('独立复核查阅默认拼图外的当前帧，分层和声音保持作者设计',async t=>{
  const {studioAgent}=await import('../studio-agent.mjs');
  const {root,media,signal,...body}=setup(t);
  let seen=false;
  const plan=await studioAgent({directory:root,state:{job:body.doc,registry:new Map()},signal,
    invoke:async args=>{
      if(args.studio){
        assert(args.prompt.includes(agentContract()));
        args.report({phase:'request',supportsImages:true});
        return JSON.stringify({objects:[{...ball,motion:{x:'200*t'}},{id:'price',kind:'text',text:'SKU'}]});
      }
      assert(args.audit);
      const read=await args.observe('video_frames',{frames:[37]},signal);
      assert.equal(read.details.frames[0].frame,37);
      assert.equal(read.content[1].type,'image');
      seen=true;
      return '{"pass":true}';
    }},{...body,prompt:'生成移动的小球和价格，单独分层',newVideo:true},media,{});
  assert(seen);
  assert.deepEqual(plan.scene.objects.map(o=>o.id),['orb','price']);
  assert.deepEqual(plan.report.observedFrames,[37]);
});
