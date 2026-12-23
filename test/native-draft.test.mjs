import assert from 'node:assert/strict';
import {execFile,spawnSync} from 'node:child_process';
import {promisify} from 'node:util';
import {test} from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import {fixture} from '../runtime/test/creation-case.mjs';
import {requirements} from '../runtime/src/creation-requirements.mjs';
import {createAgentDraft} from '../src/agent-draft.mjs';
import {taskChannel} from '../src/agent-channel.mjs';
import {agentMcpInjection} from '../src/agent-mcp.mjs';
import {hash,saveJson} from '../src/files.mjs';

const canvas={width:640,height:360,fps:30,seconds:8};
function project(t){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'vb-native-draft-'));
  const {id,doc}=fixture(root,false);
  const scene=doc.manifest.compositions[0];
  scene.objects=[];scene.timing.events=[];
  saveJson(path.join(root,'vidbricks-project.json'),doc.manifest);
  t.after(()=>fs.rmSync(root,{recursive:true,force:true,maxRetries:3}));
  return {root,id,doc,signal:AbortSignal.timeout(90000)};
}
async function connect(root,ticket){
  const config=agentMcpInjection({protocol:'codex'},root,ticket).config.mcp_servers.vidbricks;
  const client=new Client({name:'local-draft-check',version:'1'});
  await client.connect(new StdioClientTransport(config));
  const request=(name,args={})=>client.callTool({name,arguments:args});
  const call=async(name,args)=>{
    const {content,isError}=await request(name,args);
    if(isError)throw Error(content[0].text);
    return JSON.parse(content[0].text);
  };
  return {client,request,call};
}
test('外部观察可直接补交、查询和失效，不改写镜头；专项参考只随启用的配置返回',async t=>{
  for(const [topic,color,reviewProfile] of [['产品拆解','blue','general'],['动作演示','green','game-ad']]){
    const base=project(t),{root}=base;
    const source='sample.webm',file=path.join(root,'public',source);
    const render=fill=>{
      const made=spawnSync('ffmpeg',['-v','error','-y','-f','lavfi','-i','color=c='+fill+':size=64x64:rate=10:duration=1','-c:v','libvpx-vp9',file]);
      if(made.error?.code==='ENOENT')return false;
      assert.equal(made.status,0,String(made.stderr));return true;
    };
    if(!render(color))return t.skip('需要 ffmpeg 生成临时参考');
    const draft=await createAgentDraft({...base,prompt:topic+'，全程静音',settings:{...canvas,seconds:3},reviewProfile,autoSound:false,references:[source]});
    try{
      const call=async(name,args={})=>{
        const r=await draft.execute(name,args);
        if(r.isError)throw Error(r.content[0].text);
        return JSON.parse(r.content[0].text);
      };
      const info=await call('video_begin',{prompt:topic});
      assert.equal(!!info.specialist,reviewProfile==='game-ad');
      const objects=[{id:'badge',kind:'ellipse',pivot:[128,128],size:[80,80],editGroup:'subject',keys:[{f:0,scale:0},{f:15,scale:1},{f:65,scale:100}]},
        {id:'detail',kind:'rectangle',size:[40,40],pivot:[200,150],opacity:.3,editGroup:'subject'}];
      const receipt=await call('video_write',{path:'scene.json',content:JSON.stringify({objects})});
      assert.ok(receipt.unitWarnings?.length);
      const before=draft.snapshot().revision;
      const initial=await call('video_verify',{section:'referenceEvidence'});
      assert.equal(initial.referenceEvidence[0].source,'unverified');
      const revision=hash(fs.readFileSync(file));
      const references=[{path:source,revision,frames:[0,5],composition:'居中',rhythm:'匀速',motion:'静止'}];
      const proof=await call('video_verify',{references,section:'referenceEvidence'});
      assert.equal(proof.referenceEvidence[0].source,'selfReport');
      assert.equal(proof.performance.visualCacheHit,true);
      assert.equal(proof.revision,initial.revision);
      assert.equal(draft.snapshot().revision,before);
      const summary=await call('video_verify',{section:'summary'});
      assert.equal(summary.performance.auditCacheHit,true);
      render('red');
      await assert.rejects(call('video_verify',{references}),/版本|变化/);
    }finally{draft.close();}
  }
});
test('纯音量调整复用已渲染的画面，重新测量导出混音；改画面必须重绘',async t=>{
  for(const [topic,kind] of [['讲解字幕','text'],['标志展示','ellipse']]){
    const base=project(t);
    const draft=await createAgentDraft({...base,prompt:topic,settings:{...canvas,seconds:3},autoSound:false});
    try{
      const call=async(name,args={})=>{
        const r=await draft.execute(name,args);
        assert(!r.isError,r.content[0].text);
        return JSON.parse(r.content[0].text);
      };
      const objects=[{id:'subject',kind,pivot:[218,120],size:[180,100],...kind==='text'?{text:'Intro'}:{}},
        {id:'voice',kind:'audio',path:'hit.wav',volume:30}];
      await call('video_write',{path:'scene.json',content:JSON.stringify({objects})});
      const check=()=>call('video_verify',{section:'validation'});
      const first=await check();
      await call('video_patch',{patches:[{id:'voice',changes:{volume:60}}]});
      const second=await check();
      assert.notEqual(first.revision,second.revision);
      assert.equal(second.performance.visualCacheHit,true);
      assert.equal(second.performance.auditCacheHit,false);
      assert(second.validation.audio.peak>first.validation.audio.peak);
      await call('video_patch',{patches:[{id:'subject',changes:{pivot:[320,145]}}]});
      assert.equal((await check()).performance.visualCacheHit,false);
    }finally{draft.close();}
  }
});
test('自然语言中的日期、型号、文件名和秒数不产生帧范围，保留显式帧校验',()=>{
  for(const prompt of ['介绍型号 800-400','对照 20230101-093000.mov 拍摄','展示区间 3-1 秒','参照 32-88 展示玩法'])
    assert.doesNotThrow(()=>requirements({prompt},[]));
  for(const prompt of ['第 42 帧到第 17 帧放大','frames 42-17 zoom','第42-17帧放大','参照 100-88，42 到 17 帧放大'])
    assert.throws(()=>requirements({prompt},[]),/帧区间无效.*42.*17/);
  assert.doesNotThrow(()=>requirements({prompt:'第 12 帧到第 29 帧放大'},[]));
});
test('原生 MCP 与编辑器共享未保存候选、素材观察、分页、声音和下一轮预览，过期不切换磁盘',async t=>{
  const base=project(t),{root,signal}=base,entry={protocol:'codex'};
  const before=fs.readFileSync(path.join(root,'vidbricks-project.json'));
  const open=async options=>{
    const draft=await createAgentDraft({...base,confirmDesign:()=>assert.fail('未要求审图'),...options});
    const link=await taskChannel({...draft,root,entry,signal});
    const rpc=await connect(root,link.ticket);
    return {...rpc,draft,link};
  };
  const first=await open({prompt:'制作骑行短片，镜头参照 20240103-091500.mov，静音',settings:canvas});
  let next;
  try{
    const {client,call,request,draft,link}=first;
    const cli=async(...args)=>JSON.parse((await promisify(execFile)(process.execPath,[link.location,...args])).stdout);
    const tools=(await client.listTools()).tools.map(s=>s.name);
    assert(tools.includes('video_compute')&&tools.includes('video_pick')&&!tools.includes('video_apply'));
    assert((await call('project_assets')).some(row=>row.source==='gel-0.svg'));
    const image=await request('video_pick',{source:'public/gel-0.svg',frames:[0]});
    assert.equal(image.content[1]?.type,'image',image.content[0].text);
    const original=await cli('--files','video_pick',JSON.stringify({source:'public/gel-0.svg',frames:[0]}));
    const media=original.content.find(b=>b.file);
    assert.equal(media.frame,0);
    assert.equal(media.revision,original.details.revision);
    assert.equal(fs.readFileSync(media.file,'base64'),image.content[1].data);
    const info=await call('video_begin',{prompt:'简写',references:['gel-0.svg']});
    assert.match(info.userPrompt,/骑行短片/);
    assert.equal(info.prompt,'简写');
    const failed=await request('video_write',{path:'scene.json',content:JSON.stringify({
      objects:[{id:'oversize',kind:'ellipse',size:[30,30],keys:[{f:1,scale:401}]}]})});
    assert(failed.isError);
    const issue=JSON.parse(failed.content[0].text);
    assert.deepEqual([issue.object,issue.field,issue.actual,issue.allowed,issue.unit],['oversize','keys[0].scale',401,[0,400],'%']);
    const receipt=await call('video_append',{objects:[{id:'wheel',kind:'ellipse',size:[80,80],pivot:[80,80]}]});
    const patch=await call('video_patch',{revision:receipt.revision,patches:[{id:'wheel',changes:{pivot:[112,140],editGroup:'rotor'}}]});
    assert.equal(patch.sceneRevision,(await call('video_task')).sceneRevision);
    assert.notEqual(patch.sceneRevision,receipt.sceneRevision);
    await assert.rejects(call('video_patch',{revision:receipt.revision,patches:[{id:'wheel',changes:{pivot:[20,20]}}]}),/已变化/);
    const frames=Array.from({length:13},(_,i)=>i*2);
    const seen=[];
    for(let offset=0;offset!==undefined;){
      const {content}=await request('video_pick',{source:'draft',frames,offset});
      const page=JSON.parse(content[0].text);
      assert.equal(page.returned,frames.length);
      assert.equal(page.returned,content.filter(b=>b.type==='image').length);
      seen.push(...page.frames.map(row=>row.frame));
      offset=page.next;
    }
    assert.deepEqual(seen,frames);
    const part=await call('video_audio',{from:0,to:240});
    assert.equal(part.complete,false);assert.equal(part.next,180);
    const full=await call('video_audio',{from:0,to:240,summary:true});
    assert.equal(full.complete,true);assert.equal(full.to,240);
    assert.equal(full.summary.clippedSamples,0);
    const verification=await call('video_verify');
    const summary=await call('video_verify',{section:'summary'});
    assert.equal(summary.performance.auditCacheHit,true);
    assert.equal(summary.revision,verification.revision);
    assert.equal(summary.coverage.fullAcceptance,'unverified');
    const pages=await cli('--collect','video_pick',JSON.stringify({source:'draft',frames:[4,0,8],limit:2}));
    assert.deepEqual(pages.content.map(b=>b.frame),[4,0,8]);
    assert(pages.content.every(b=>b.revision===summary.revision&&fs.existsSync(b.file)));
    assert.equal((await call('video_task',{section:'layers'}))[0].editGroup,'rotor');
    if(!verification.validation.requirements.items.length)
      assert.equal(verification.validation.requirements.status,'not_requested');
    assert.equal(verification.delivery.status,'not_requested');
    const snapshot=draft.snapshot();
    assert.equal(snapshot.metrics.writes,2);
    assert.equal(snapshot.metrics.frameImages,18);
    assert.equal(snapshot.metrics.measurements,2);
    next=snapshot.next;
    assert.deepEqual(next.manifest.compositions[0].objects[0].pivot,[112,140]);
    await link.close();
    await assert.rejects(call('video_task'),/已结束/);
  }finally{
    await first.client.close();await first.link.close();first.draft.close();
  }
  const previewRevision=hash(JSON.stringify([next.manifest,next.values]));
  const second=await open({doc:next,previewRevision,prompt:'沿用上一版'});
  try{
    const proposal=await second.call('video_proposal');
    assert.equal(proposal.previewRevision,previewRevision);
    assert.equal((await second.call('video_task')).objects,1);
    assert.deepEqual((await second.call('video_read',{path:'scene.json'})).objects[0].pivot,[112,140]);
    assert.equal(second.draft.snapshot().metrics.writes,0);
    assert.deepEqual(fs.readFileSync(path.join(root,'vidbricks-project.json')),before);
  }finally{
    await second.client.close();await second.link.close();second.draft.close();
  }
});
test('独立工程的部分原生替换保留合成契约，错误写入原子拒绝，按精确版本应用长提案',async t=>{
  const {root,id}=project(t);
  const {client,call}=await connect(root);
  try{
    await call('video_begin',{prompt:'生成产品介绍，展示型号 700-200，静音',settings:canvas});
    const objects=Array.from({length:96},(_,i)=>({id:'label'+i,kind:'rectangle',pivot:[100,100],size:[80,80],to:240}));
    const first=await call('video_compute',{mode:'replace',expression:JSON.stringify({id,objects})});
    const task=await call('video_task');
    assert.equal(task.duration,240);
    assert.equal(task.sceneRevision,first.sceneRevision);
    assert.equal(task.objects,objects.length);
    await assert.rejects(call('video_write',{path:'scene.json',content:JSON.stringify({id,objects:[{...objects[0],props:{radius:99999}}]})}),/范围|radius/);
    assert.equal((await call('video_task')).sceneRevision,first.sceneRevision);
    const last=await call('video_compute',{mode:'patch',revision:first.proposalRevision,
      expression:'({patches:[{id:"label0",changes:{pivot:[170,124]}}]})'});
    await assert.rejects(call('video_apply',{revision:first.proposalRevision}),/已变化/);
    const applied=await call('video_apply',{revision:last.proposalRevision});
    assert.equal(applied.revision,last.proposalRevision);
    const saved=JSON.parse(fs.readFileSync(path.join(root,'vidbricks-project.json'))).compositions[0];
    assert.equal(saved.layerVersion,1);assert.equal(saved.timing.duration,240);
    assert.deepEqual(saved.objects[0].pivot,[170,124]);
    assert(saved.objects.every(row=>row.to===240));
  }finally{await client.close();}
});
test('工作文件和 Studio 批量写入共用版本，跨页汇总能检测片尾声音，精确确认免逐页阅读',async t=>{
  const {root}=project(t);
  const {client,call,request}=await connect(root);
  try{
    await call('video_begin',{prompt:'制作星空动画，片尾提示音，参考素材编号 950-710',autoSound:false,settings:canvas});
    const objects=Array.from({length:100},(_,i)=>({id:'star-'+i,kind:'ellipse',size:[8,8],
      pivot:[20+i%10*52,20+Math.floor(i/10)*30],keys:[{f:0,x:0},{f:230,x:8}]}));
    objects.push({id:'end',kind:'audio',path:'hit.wav',from:205,to:239,volume:70});
    const file='work/sky.json';
    await call('video_workspace',{action:'write',path:file,content:JSON.stringify({objects})});
    const staged=await call('video_stage_file',{path:file,target:'scene.json'});
    const updated=await call('video_compute',{mode:'patch',revision:staged.revision,
      expression:'({patches:[{id:"star-0",changes:{size:[12,12]}}]})'});
    assert.notEqual(updated.proposalRevision,staged.proposalRevision);
    const summary=await call('video_proposal');
    assert.equal(summary.revision,updated.proposalRevision);
    assert(summary.changed.every(row=>!row.keys));
    const page=await request('video_proposal',{page:1});
    assert.match(page.content[0].text,/^Page 1 \/ \d+/);
    const start=await call('video_audio',{from:0,to:240});
    assert(start.levels.every(row=>row[1]===0));
    const full=await call('video_audio',{summary:true});
    assert(full.complete&&full.summary.peak16>0);
    await assert.rejects(call('video_apply',{revision:staged.proposalRevision}),/已变化/);
    const applied=await call('video_apply',{revision:updated.proposalRevision});
    assert.equal(applied.revision,updated.proposalRevision);
    const scene=JSON.parse(fs.readFileSync(path.join(root,'vidbricks-project.json'))).compositions[0];
    assert.deepEqual(scene.objects.find(row=>row.id==='star-0').size,[12,12]);
  }finally{await client.close();}
});
