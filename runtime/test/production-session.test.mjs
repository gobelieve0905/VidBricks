import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StreamableHTTPClientTransport} from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import {piLines} from '../../src/pi-stream.mjs';
import {mediaContext} from '../../test/legacy/media-context.mjs';
import {serveMcp} from '../../src/mcp.mjs';
import {toolGuard} from '../../test/legacy/tool-guard.mjs';
import {evidenceLedger} from '../../src/agent-feedback.mjs';
import {liveProduction} from '../../src/live-production.mjs';
import {registerNative} from '../../test/legacy/native-register.mjs';
import {limitReads} from '../../src/creation-query.mjs';
import {readJson,saveJson} from '../../src/files.mjs';
import {fixture} from './creation-case.mjs';
import {compileScene} from '../agent-scene.mjs';
const incident=readJson(new URL('fixtures/pi-media-burst.json',import.meta.url));
test('自选画面跨版本同帧对比，忽略其他视口和订阅指令，重置后不继承旧图',async()=>{
  const ledger=evidenceLedger();
  const read=(revision,first,w=320)=>ledger.capture('video_frames',async()=>({
    details:{composition:'alpha',revision,fps:30,frames:[{frame:17,seconds:17/30},{frame:22,seconds:22/30}],w,h:180},
    content:[{type:'text',text:'{}'},{type:'image',data:first},{type:'image',data:'c'}]
  }));
  ledger.observe({type:'tool_execution_end',toolName:'video_workspace',result:{details:{watch:{frames:[17,22]}}}});
  assert.equal(ledger.counts.frameErrors,0);
  await read('original','a');
  assert.equal((await read('smaller','b',160)).details.comparison,undefined);
  const changed=await read('edit','b');
  assert.deepEqual(JSON.parse(changed.content[0].text).comparison,[
    {frame:17,previousRevision:'original',identical:false},{frame:22,previousRevision:'original',identical:true}
  ]);
  assert.equal(changed.content.length,3);
  ledger.reset();
  assert.equal((await read('next','b')).details.comparison,undefined);
});
test('真实失败脱敏回放，46 次请求、81 张画面，结束汇总不再吞掉真实终态',()=>{
  const ledger=evidenceLedger();
  for(const [id,frames] of incident.requests)ledger.observe({type:'tool_execution_end',toolName:'video_pick',result:{
    content:frames.map(()=>({type:'image',data:'AA=='})),details:{revision:'r',asset:'media-'+id,frames:frames.map(frame=>({frame,seconds:frame/30}))}}});
  assert.equal(ledger.counts.frameRequests,46);
  assert.equal(ledger.counts.frameImages,incident.images);
  assert.equal(ledger.counts.frameErrors,0);assert.equal(ledger.counts.uniqueFrames,80);
  assert.equal(ledger.summary().sources.length,43);
  const size=incident.base64ByTurn.reduce((a,b)=>a+b,0);
  assert.equal(size,48702424);
  for(const reason of ['stop','error','aborted']){
    const events=[];
    const push=piLines(e=>events.push(e),assert.fail);
    const data='A'.repeat(65536);
    const aggregate=(type,n)=>{
      for(const ch of '{"type":"'+type+'","messages":[{"data":"')push(ch);
      while(n>=data.length){push(data);n-=data.length;}
      push(data.slice(0,n)+'"}]}\n');
    };
    for(const n of incident.base64ByTurn)aggregate('turn_end',n);
    push(JSON.stringify({type:'message_end',message:{role:'assistant',stopReason:reason}})+'\n');
    aggregate('agent_end',size);
    push('{"type":"agent_settled"}\n');
    assert.deepEqual(events.map(e=>e.type),['message_end','agent_settled']);
    assert.equal(events[0].message.stopReason,reason);
  }
  const rows=[];
  const push=piLines(e=>rows.push(e.type),assert.fail,44);
  push('{"type":"one","text":"一二三"}\n{"type":"two","text":"four"}\n');
  assert.deepEqual(rows,['one','two']);
});
test('复核无会话时记录失败类型和数值位置，保护素材路径与错误原文，重置时清空',async()=>{
  const ledger=evidenceLedger();
  ledger.observe({type:'tool_execution_start',toolCallId:'a',toolName:'video_frames',
    args:{asset:'private.mp4',frames:[17,98],crop:{x:90,width:400,key:'sensitive'}}});
  ledger.observe({type:'tool_execution_end',stage:'audit',toolCallId:'a',toolName:'video_frames',isError:true,
    result:{content:[{type:'text',text:'裁剪区域超出 320×240 /private/name Bearer secret'}]}});
  const item=ledger.summary().frameFailures[0];
  assert.equal(item.stage,'audit');
  assert.equal(item.code,'crop');
  assert.deepEqual(item.selection,{frames:[17,98],crop:{x:90,width:400}});
  assert.doesNotMatch(JSON.stringify(item),/private|secret|sensitive/);
  for(let i=0;i<26;i++)await assert.rejects(ledger.capture('video_pick',async()=>{throw Error('超出时长')},{frames:[99+i]}));
  assert.equal(ledger.summary().frameFailures.length,24);
  assert.equal(ledger.summary().frameFailures.at(-1).selection.frames[0],124);
  assert.equal(ledger.counts.frameErrors,27);
  ledger.reset();assert.equal(ledger.diagnostics().frameFailures,undefined);
});

test('Responses 仅释放历史图片，保留新批次、原图、文本和工具回执',()=>{
  const img=n=>({type:'input_image',image_url:'data:image/png;base64,'+'A'.repeat(n)});
  const output=n=>({type:'function_call_output',output:[{type:'input_text',text:'f=713'},img(n)]});
  const input=[output(150),{type:'function_call'},output(100),output(101)];
  const out=mediaContext({input},50);
  assert.equal(out.images,2);assert.equal(out.deferred,1);
  assert.equal(out.payload.input[0].output[0].text,'f=713');
  assert.equal(out.payload.input[0].output[1].type,'input_text');
  assert.equal(input[0].output[1].type,'input_image');
  assert.deepEqual(out.payload.input.slice(1),input.slice(1));
  const recent=mediaContext({input:[output(150),{type:'function_call'},output(500)]},200);
  assert.equal(recent.images,2);
  assert.equal(recent.deferred,0);
  const guard=toolGuard();
  for(const field of ['maxEdge','frames','fps','seconds'])assert.equal(guard({type:'tool_execution_end',toolName:'video_frames',
    isError:true,args:{[field]:-1},result:{content:[{type:'text',text:'Invalid input '+field}]}}).stop,false);
});
function setup(t){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'vb-parity-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const data=fixture(root,false);
  data.doc.manifest.compositions[0].objects=[];
  saveJson(path.join(root,'vidbricks-project.json'),data.doc.manifest);
  return {...data,root};
}
async function http(t,root){
  const server=await serveMcp({root,port:0});
  const {url}=readJson(path.join(root,'.vidbricks-mcp-'+server.address().port+'.json'));
  const client=new Client({name:'regression',version:'1'});
  await client.connect(new StreamableHTTPClientTransport(new URL(url)));
  t.after(async()=>{await client.close();server.closeAllConnections();await new Promise(r=>server.close(r));});
  return async(name,args={})=>{
    const r=await client.callTool({name,arguments:args});
    if(r.isError)throw Error(r.content[0].text);
    return r;
  };
}
const data=r=>JSON.parse(r.content[0].text);
const settings={width:1080,height:1920,fps:30,seconds:59};
const scene={...settings,objects:[{id:'ball-{i}',repeat:2,kind:'ellipse',size:[80,80],pivot:['120+200*i',150],props:{tint:'#ff3366'}}],soundtrack:'authored'};
const brief={prompt:'1080x1920，时长59秒，英语，两个泡泡分别可编辑',settings,references:['gel-0.svg']};
test('工程 HTTP 与窗口连续操作和 Studio 编译同一规格，重读、局改及跨请求验收保留实例',async t=>{
  const {root,doc,id}=setup(t);
  const call=await http(t,root);
  const w={},snap={composition:id,manifest:doc.manifest,values:doc.values,base:1,generation:1,production:true};
  const windowCall=(method,args)=>liveProduction(root,w,snap,{method,...args},async()=>({applied:true}));
  const expected=compileScene(scene,{id,settings,files:[]}).scene;
  for(const invoke of [call,windowCall]){
    await invoke('video_begin',{...brief,autoSound:false});
    const catalog=data(await invoke('video_resources',{queries:[{kind:'component',query:'Tile'}]}));
    assert.equal(catalog.results[0][0].component,'Tile');
    assert.equal(data(await invoke('video_task',{section:'instruction'})).prompt,brief.prompt);
    await invoke('video_pick',{source:'gel-0.svg',frames:[0]});
    assert.equal(data(await invoke('video_task',{section:'evidence'})).counts.frameImages,1);
    await invoke('video_compute',{mode:'replace',expression:'('+JSON.stringify(scene)+')'});
    const task=data(await invoke('video_task'));
    assert.equal(task.duration,1770);
    assert.equal(data(await invoke('video_task',{section:'evidence'})).counts.writes,1);
    assert.equal(task.settings.width,1080);assert.equal(task.settings.height,1920);
    const compiled=invoke===call?data(await invoke('video_read',{path:'vidbricks-project.json'})):w.stage.manifest;
    assert.deepEqual(compiled.compositions[0],expected);
    const found=data(await invoke('video_context',{id:'ball-1',fields:['pivot','motion']}));
    assert.deepEqual(found.pivot,expected.objects.find(n=>n.id==='ball-1').pivot);
    assert.equal(found.motion,null);
    await invoke('video_patch',{patches:[{id:'ball-1',changes:{pivot:[401,160]}}]});
    const shot=data(await invoke('video_check',{shot:1}));
    assert.equal(shot.status,'preview');assert.equal(shot.final,false);
    const {ticket}=data(await invoke('video_verify',{background:true}));
    assert.ok(ticket);
    let report;
    for(let i=0;i<600;i++){
      await wait(100); report=data(await invoke('video_verify',{ticket}));
      if(report.status!=='running')break;
    }
    assert.deepEqual(report.validation.instances.map(n=>n.id).sort(),['ball-0','ball-1']);
    await assert.rejects(invoke('video_proposal',{page:999}),/页码/);
    if(invoke===windowCall)await assert.rejects(invoke('video_apply',{revision:w.stage.revision}),/预览/);
    else await assert.rejects(invoke('video_apply'),/预览/);
    await invoke('video_proposal',{});
  }
  await assert.rejects(call('video_pick',{source:'draft',frames:[0],layer:'ball-0'}));
  await call('video_apply');
  assert.equal(readJson(path.join(root,'vidbricks-project.json')).compositions[0].timing.duration,1770);
});
test('HTTP 大于 4 MiB 和细分续写，未完成的块不能成为提案',async t=>{
  const {root}=setup(t),call=await http(t,root);
  const name='src/sample.txt';
  await call('video_write',{path:name,content:'a'.repeat(4194305)});
  await call('video_discard');
  const one=data(await call('video_write',{path:name,content:'abcd',chunk:{offset:0,last:false}}));
  assert.equal(one.next,4);
  await assert.rejects(call('video_write',{path:name,content:'e',chunk:{offset:4,last:true,revision:'wrong'}}));
  await call('video_write',{path:name,content:'e',chunk:{offset:4,last:true,revision:one.revision}});
  assert.equal((await call('video_read',{path:name})).content[0].text,'abcde');
  assert.equal(fs.existsSync(path.join(root,name)),false);
});
test('433 层 CLI 原生制作工具翻页可重建完整清单',async t=>{
  const {root,doc}=setup(t);
  doc.manifest.compositions[0].objects=Array.from({length:433},(_,i)=>({id:'bubble-'+i,from:0,to:90,component:'Shape'}));
  const tools={};registerNative({registerTool:t=>tools[t.name]=limitReads(root,t,false)},root,{read:()=>JSON.stringify(doc.manifest)});
  const get=async page=>(await tools.video_task.execute('',{section:'layers',page})).content[0].text;
  const pages=Number((await get(1)).match(/^Page 1 \/ (\d+)/)[1]);
  assert.ok(pages>2);
  let all='';for(let i=1;i<=pages;i++)all+=(await get(i)).split('\n').slice(1).join('\n');
  assert.equal(JSON.parse(all).at(-1).id,'bubble-432');
});

test('HTTP 与窗口用同一 drawing、局部时钟、条件控件与合成音轨验收，追加保持原稿',async t=>{
  const {root,id,doc}=setup(t),call=await http(t,root),w={};
  const snap={composition:id,manifest:doc.manifest,values:doc.values,base:1,generation:1,production:true,soundTransfer:true};
  const {receiveSounds}=await import('../staged-sound.mjs');
  const {releaseAssets,assetFile}=await import('../../src/content-project.mjs');
  t.after(()=>releaseAssets(root));
  let applied;
  const windowCall=(method,args)=>liveProduction(root,w,snap,{method,...args},async cmd=>{
    assert.equal(cmd.sounds.length,1);
    receiveSounds(root,cmd.manifest,cmd.sounds);
    applied=cmd;return {applied:true};
  });
  const path='drawings/art.tsx',content='const Splash=({motion,props}:any)=><svg width="120" height="120"><circle cx="60" cy="60" r={42*(1-Math.min(1,motion.localFrame/props.life))} fill="red"/></svg>;export default {Splash};';
  const scene={objects:[
    {id:'bg',kind:'rectangle',size:[640,360],props:{tint:'#123456',radius:0}},
    {id:'burst',component:'Splash',size:[120,120],from:98,to:118,props:{life:20}}],
    components:[{name:'Splash',props:{life:{type:'number',label:'时长',default:18,range:[8,30],editable:true}}}],
    checks:[{id:'burst',op:'props',frame:105,value:{life:11}}],soundtrack:'authored'};
  for(const invoke of [windowCall,call]){
    await invoke('video_begin',{prompt:'4秒，水花',settings:{width:640,height:360,fps:30,seconds:4},autoSound:false});
    await invoke('video_write',{path,content});
    assert.equal((await invoke('video_read',{path})).content[0].text,content);
    await invoke('video_write',{path:'scene.json',content:JSON.stringify(scene)});
    await invoke('video_append',{objects:[{kind:'audio',id:'cue',from:98,to:115,sound:{kind:'sfx',wave:'bell',notes:[[0,.15,79,.24]]}}]});
    const report=data(await invoke('video_verify',{}));
    assert.ok(report.validation,JSON.stringify(report).slice(0,400));
    assert.ok(JSON.stringify(report).includes('life'));
    const proposal=data(await invoke('video_proposal',{}));
    await invoke('video_apply',{revision:proposal.revision});
    if(invoke===windowCall){
      const {attachDrawings}=await import('../generated-art.mjs');
      const {sources}=attachDrawings(root,{manifest:snap.manifest},{components:scene.components},{[path]:content},id);
      Object.assign(snap,{manifest:applied.manifest,sources:[...sources],base:2});
      const after=await invoke('video_pick',{source:'draft',frames:[105,20]});
      assert.deepEqual(after.details.frames.map(row=>row.frame),[105,20]);
      const key=(applied.manifest.publicDir??'public')+'/'+applied.sounds[0].name;
      assert(!fs.existsSync(root+'/'+key));
      assert.equal(fs.readFileSync(assetFile(root,key)).toString('ascii',0,4),'RIFF');
      const mix=await invoke('video_audio',{from:98,to:110,wav:true});
      assert(mix.content.some(b=>b.type==='audio'&&b.data?.length>1200));
      releaseAssets(root);
    }
  }
  assert.equal(applied.drawing.files[path],content);
  assert.equal(readJson(root+'/vidbricks-project.json').compositions[0].objects.length,3);
});

test('新任务首次增量追加即按用户规格制作，丢弃后无残余绘制或原话',async t=>{
  const {root}=setup(t),call=await http(t,root);
  await call('video_begin',brief);
  await call('video_append',{objects:[{kind:'rectangle',id:'blue',size:[80,80]}]});
  const task=data(await call('video_task'));
  assert.equal(task.duration,1770);
  assert.equal(data(await call('video_read',{path:'scene.json'})).objects[0].kind,'rectangle');
  await assert.rejects(call('video_verify'),/草稿尚未完成/);
  assert.equal(data(await call('video_check',{shot:1})).final,false);
  await call('video_append',{objects:scene.objects});
  assert.equal(data(await call('video_verify')).validation.instances.length,2);
  await call('video_write',{path:'drawings/art.tsx',content:'export default {}'});
  await call('video_discard');
  assert.equal(data(await call('video_task',{section:'instruction'})).prompt,'');
  await assert.rejects(call('video_read',{path:'drawings/art.tsx'}),/没有/);
});

test('直接和计算追加重复主体都保留既有原生行，切换草稿让后台回执失效',async t=>{
  const {root,doc,id}=setup(t);
  const native={id:'base',name:'底层',component:'Shape',props:{tint:'#ff3300',radius:4},pivot:[100,100],size:[58,40],from:0,to:90,scalable:true};
  doc.manifest.compositions[0].objects.push(native);
  doc.manifest.componentVersions.Shape=1;
  saveJson(root+'/vidbricks-project.json',doc.manifest);
  const call=await http(t,root);
  for(const mode of ['video_append','video_compute']){
    await call(mode,mode==='video_compute'?{mode:'append',expression:JSON.stringify(scene.objects)}:{objects:scene.objects});
    const before=data(await call('video_read',{path:'vidbricks-project.json'})).compositions[0];
    assert.deepEqual(before.objects[0],native);
    assert.deepEqual(before.objects.slice(0,3).map(o=>o.id),['base','ball-0','ball-1']);
    assert(!before.objects.some(o=>o.audio),'只追加图形时不改声音');
    const {ticket}=data(await call('video_verify',{background:true,composition:id}));
    await call('video_patch',{patches:[{id:'ball-0',changes:{pivot:[202,176]}}]});
    await assert.rejects(call('video_verify',{ticket}),/过期/);
    assert.deepEqual(data(await call('video_read',{path:'vidbricks-project.json'})).compositions[0].objects[0],native);
    await call('video_discard');
  }
});

test('长检查可在本地等待并读取进度，取消轮询不丢失整片任务，旧版结果失效',async()=>{
  const {runAudit}=await import('../../src/production-transport.mjs');
  const state={},pending=Promise.withResolvers();
  let attempts=0;
  const run=async(signal,notify)=>{
    attempts++;notify(38,150);
    return pending.promise;
  };
  const call=(args,signal)=>runAudit(state,'snapshot',args,signal,run);
  const status=r=>JSON.parse(r.content[0].text);
  const {ticket}=status(await call({background:true}));
  assert.equal(status(await call({})).ticket,ticket);
  assert.throws(()=>call({ticket,frames:[45]}),/轮询/);
  assert.equal(runAudit(state,'snapshot',{frames:[17,45]},undefined,()=>'independent'),'independent');
  assert.equal(attempts,1);
  assert.deepEqual(status(await call({ticket})).progress,{phase:'controls',done:38,total:150});
  const controller=new AbortController();
  const waitFor=call({ticket,waitMs:45000},controller.signal);
  controller.abort();
  await assert.rejects(waitFor,/abort/i);
  assert.equal(status(await call({ticket,waitMs:5})).status,'running');
  const done=call({ticket,waitMs:45000});
  pending.resolve({content:[{type:'text',text:'{"ok":true}'}]});
  assert.equal(status(await done).ok,true);
  assert.equal(attempts,1);
  assert.throws(()=>runAudit(state,'changed',{ticket},undefined,run),/过期/);
  const next=status(await runAudit(state,'new',{background:true},undefined,()=>new Promise(()=>{})));
  const stale=runAudit(state,'new',{ticket:next.ticket,waitMs:45000},undefined,run);
  state.job.stop.abort();
  await assert.rejects(stale,/过期/);
});

test('同一会话复用逐层模拟时，换稿重算，独立会话互不影响，预览不做整片模拟',async t=>{
  const {checkPositionProject}=await import('../../src/position-check.mjs');
  const {root,doc}=setup(t);
  const editSession={};
  const check=(edits=true,session=editSession)=>checkPositionProject(root,{edits,editSession:session,requireLayers:true});
  assert.equal(check().simulated,0);
  doc.manifest.compositions[0].objects=[{id:'sky',name:'sky',component:'Shape',size:[240,300],pivot:[140,180],
    from:1,to:40,scalable:true,props:{tint:'#2468ac',radius:8}}];
  doc.manifest.componentVersions.Shape=1;
  saveJson(path.join(root,'vidbricks-project.json'),doc.manifest);
  assert.equal(check(false).simulated,undefined);
  const first=check().simulated;
  assert.ok(first>0);
  assert.equal(check().simulated,first);
  assert.equal(check(true,{}).simulated,first);
  doc.manifest.compositions[0].objects=[];
  saveJson(path.join(root,'vidbricks-project.json'),doc.manifest);
  assert.equal(check().simulated,0);
});
