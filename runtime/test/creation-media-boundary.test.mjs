import './offline-environment.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {InMemoryTransport} from '@modelcontextprotocol/sdk/inMemory.js';
import {makeMcpServer} from '../../src/mcp.mjs';
import {fixture} from './creation-case.mjs';
import {createAgentDraft} from '../../src/agent-draft.mjs';
import {checkDeliveryScene,checkTaskMedia} from '../src/delivery-check.mjs';
import {localRows} from '../resource-selection.mjs';
import {taskMedia} from '../../src/task-media.mjs';
import {readJson,saveJson} from '../../src/files.mjs';
import {shiftSelection} from '../../src/layers.mjs';
import {schema} from '../src/schema.mjs';
import {proposal} from '../src/guard.mjs';
import {agentTurn,mergeIndependent,recoverAgentDraft,verifyAgentDraft} from '../agent-turn.mjs';
import {linkAgent} from '../../src/agent-catalog.mjs';
import {validateProject} from '../src/contract.mjs';
import {replaceMedia} from '../src/editor/library-model.mjs';
import {renderExport} from '../host.mjs';

const picture=(path,id='cover')=>({kind:'image',id,path,pivot:[320,180],size:[90,90]});
const write=(draft,...objects)=>draft.execute('video_write',{path:'scene.json',content:JSON.stringify({objects})});
async function open(t,options){
  const root=fs.mkdtempSync(path.join(process.env.VIDBRICKS_HOME,'media-boundary-'));
  const {id,doc}=fixture(root,false);
  const draft=await createAgentDraft({root,id,doc,signal:t.signal,autoSound:false,...options});
  t.after(()=>draft.close());
  return {draft,root,doc};
}

const guided=[{kind:'audio',id:'track',path:'hit.wav',from:0,to:24},
  {kind:'text',id:'heading',text:'Observatory',size:[240,50],pivot:[190,90]}];
const cover={...picture(),paths:['gel-0.svg','gel-1.svg','gel-2.svg']};
async function refinement(t,objects,options){
  const {draft,root}=await open(t,{prompt:'准备素材',settings:{width:640,height:360,fps:24,seconds:1}});
  await write(draft,...objects);
  const {next:doc,issue}=draft.snapshot();
  assert.equal(issue,undefined);
  const id=doc.manifest.compositions[0].id,registry=schema(doc.manifest);
  const start=async opts=>{
    const result=await createAgentDraft({root,doc,id,signal:t.signal,...options,...opts});
    t.after(()=>result.close());
    return result;
  };
  const edit=(op,value,target=options.scope.ids[0])=>proposal(registry,doc,id,0,options.scope,[{id:target,op,value}]).next;
  return {root,doc,id,registry,start,edit};
}

for(const [prompt,objects,target,op,value,source] of [
  ['平移封面插画',[cover],'cover','position',[13,14],'gel-0.svg'],
  ['修正导览字幕，保留原声',guided,'heading','text','Planetarium','hit.wav']
])test('原生文件与工具对同一选区和素材用途给出等价候选 · '+prompt,async t=>{
  const scope={kind:'selection',ids:[target]};
  const {doc,registry,start,edit}=await refinement(t,objects,{scope,prompt});
  const original=structuredClone(doc),next=edit(op,value);
  for(const options of [{},{references:['gel-1.svg']},{required:[source]},{referenceOnly:['gel-1.svg'],excluded:['gel-2.svg']}]){
    const task=await start(options);
    const candidate=task.fromFiles(structuredClone(next),registry);
    assert.ok(!candidate.previewOnly,candidate.issue+JSON.stringify(options));
    assert.equal(candidate.issue,undefined);
    assert.equal(candidate.revalidated,true);
    assert.equal(candidate.checked,false);
    assert.equal(task.snapshot().next,undefined);
    await task.execute('studio_preview',{revision:task.context.revision,operations:[{id:target,op,value}]});
    const tool=task.snapshot();
    assert.equal(tool.issue,undefined);
    assert.deepEqual(candidate.next,tool.next);
    assert.deepEqual(candidate.affected,tool.affected);
    assert.deepEqual(candidate.changes,tool.changes);
    assert.deepEqual(doc,original);
  }
});

test('原生排版保留字幕各段文字样式与音轨，不可夹带未授权的试听修改',async t=>{
  const scope={kind:'selection',ids:['heading']};
  const {doc,id,registry,start,edit}=await refinement(t,guided,{scope,prompt:'调整导览字幕的字重',required:['hit.wav']});
  const task=await start();
  const typography={basis:guided[1].text,style:{fontSize:24},runs:[{from:0,to:4,style:{fontWeight:850}}]};
  const next=edit('layer',{typography});
  const candidate=task.fromFiles(next,registry);
  assert.ok(candidate.revalidated&&!candidate.checked,candidate.issue);
  assert.deepEqual(candidate.next,next);
  const modified=structuredClone(next);
  modified.values.layers[id].edits.track={opacity:30};
  assert.ok(task.fromFiles(modified,registry).previewOnly);
  assert.deepEqual(doc.values.layers?.[id]?.edits?.heading,undefined);
  const invalid=structuredClone(next);
  invalid.values.layers[id].edits.heading.typography.runs[0].to=100;
  assert.ok(task.fromFiles(invalid,registry).previewOnly);
});

test('原生换源、隐藏与独立合并复核最终值，保留原工具稿但不沿用旧验收',async t=>{
  const scope={kind:'selection',ids:['cover']};
  const {id,registry,start,edit}=await refinement(t,[cover],{scope,prompt:'调整书封'});
  const missing=await start({required:['gel-0.svg']});
  const moved=missing.fromFiles(edit('position',[900,600]),registry);
  assert.ok(!moved.checked&&(moved.revalidated||moved.previewOnly));
  const injected=edit('layer',{opacity:68});
  injected.values.layers[id].components={other:{unknown:0}};
  assert.ok(missing.fromFiles(injected,registry).previewOnly);
  const locked=edit('layer',{opacity:68});
  locked.values.layers[id].edits.cover.locked=true;
  const guarded=await start({doc:locked,required:['gel-0.svg']});
  const changed=structuredClone(locked);
  changed.values.positions.cover=[4,6];
  const blocked=guarded.fromFiles(changed,registry);
  assert.ok(blocked.previewOnly);
  assert.match(blocked.issue,/锁定/);
  for(const next of [edit('asset','gel-1.svg'),edit('layer',{opacity:0})]){
    const pending=missing.fromFiles(next,registry);
    assert.ok(pending.previewOnly&&!pending.checked);
    assert.match(pending.issue,/未使用指定素材/);
    assert.deepEqual(pending.next,next);
  }
  const task=await start({referenceOnly:['gel-1.svg'],excluded:['gel-2.svg']});
  await task.execute('studio_preview',{revision:task.context.revision,operations:[{id:'cover',op:'position',value:[8,6]}]});
  assert.ok(!(await task.execute('video_verify',{})).isError);
  const before=task.snapshot();
  assert.ok(before.checked&&before.output);
  for(const [path,issue] of [['gel-1.svg',/仅参考/],['gel-2.svg',/排除/]]){
    const pending=task.fromFiles(edit('asset',path),registry,mergeIndependent);
    assert.ok(pending.previewOnly&&!pending.checked&&!pending.output);
    assert.match(pending.issue,issue);
  }
  const combined=task.fromFiles(edit('scale',120),registry,mergeIndependent);
  assert.ok(combined.revalidated&&!combined.previewOnly&&!combined.checked,combined.issue);
  assert.equal(combined.output,undefined);
  assert.equal(combined.coverage,undefined);
  assert.notEqual(combined.revision,before.revision);
  assert.deepEqual(combined.next.values.positions.cover,[8,6]);
  assert.equal(combined.next.values.scales.cover,120);
  assert.ok(task.fromFiles(edit('position',[6,7]),registry,mergeIndependent).previewOnly);
  assert.deepEqual(task.snapshot().next,before.next);
  assert.equal(task.snapshot().output,before.output);
});

test('原生客户端的工作副本可回收和重开，仍要人工核对，素材变化使应用凭据失效',async t=>{
  const scope={kind:'selection',ids:['cover']},prompt='平移插画';
  const {root,doc,id,registry,edit}=await refinement(t,[cover],{scope,prompt});
  const refine=path.join(root,'vidbricks-refine.json');
  saveJson(path.join(root,'vidbricks-project.json'),doc.manifest);
  saveJson(refine,doc.values);
  const log=path.join(process.env.VIDBRICKS_HOME,'copy.jsonl'),agent='local-copy';
  linkAgent({id:agent,protocol:'codex',command:process.execPath,
    args:[path.resolve(import.meta.dirname,'../../test/native-client-fixture.mjs'),'codex',log,'--edit-copy']});
  const ctx={directory:root,state:{job:doc,registry},signal:t.signal,record(){},brief:()=>prompt};
  const body={action:'refine',id,doc,scope,prompt,agent,session:'illustration',files:['gel-0.svg']};
  const next=edit('position',[15,-10]);
  saveJson(log+'.refine',next.values);
  const result=await agentTurn(ctx,body);
  const verify=candidate=>verifyAgentDraft(ctx,{id,next:candidate.next,proof:candidate.proof});
  assert.ok(result.workspaceChanges.some(row=>row.path==='vidbricks-refine.json'));
  assert.deepEqual(readJson(refine),doc.values);
  assert.ok(result.revalidated&&!result.previewOnly&&!result.checked,result.summary);
  const recovered=await recoverAgentDraft(ctx,body);
  for(const proposal of [result,recovered]){
    assert.deepEqual(proposal.next,next);
    assert.ok(proposal.revalidated&&!proposal.previewOnly&&!proposal.checked);
    assert.ok((await verify(proposal)).verified);
  }
  fs.appendFileSync(path.join(root,'public','gel-0.svg'),'\n');
  await assert.rejects(verify(recovered),/素材/);
});

test('书封的仅参考图可查看，排除和仅参考不能作为新图层交付，修正来源可继续',async t=>{
  const [required,reference,excluded]=['gel-0.svg','gel-1.svg','gel-2.svg'];
  const options={prompt:'制作书封',required:[required],referenceOnly:[reference],excluded:[excluded,'hit.wav']};
  const {draft,root,doc}=await open(t,options);
  const initial=draft.currentContext();
  for(const path of [reference,excluded]){
    await assert.rejects(draft.execute('video_begin',{prompt:'更新选材',required:[path]}),/素材用途冲突/);
    assert.equal(draft.currentContext().taskRevision,initial.taskRevision);
  }
  const observation=await draft.execute('video_pick',{source:reference,frames:[0]});
  assert.ok(observation.content.some(item=>item.type==='image'&&item.data));
  const files=taskMedia(root,doc.manifest,options);
  assert.ok(files.some(row=>row.path==='hit.wav'&&row.excluded));
  assert.ok(!localRows(doc.manifest,files).some(row=>row.id==='hit.wav'));
  for(const path of [reference,excluded]){
    await write(draft,picture(required),{...picture(path,'logo'),pivot:[100,80]});
    assert.ok(draft.snapshot().issue?.includes(path),draft.snapshot().issue);
    await assert.rejects(draft.execute('video_verify',{}),error=>error.message.includes(path)&&error.message.includes('logo'));
  }
  await write(draft,picture(required));
  const result=await draft.execute('video_verify',{});
  assert.ok(!result.isError,result.content[0].text);
  const {next,issue}=draft.snapshot();
  assert.equal(issue,undefined);
  const scene=next.manifest.compositions[0];
  assert.equal(scene.requiredAssets,undefined);
  const manual={...next.values,content:{cover:{asset:reference}}};
  assert.throws(()=>checkTaskMedia(options,scene,manual),/仅参考/);
  assert.doesNotThrow(()=>checkDeliveryScene(scene,manual));
  // A later task editing a different layer can leave the user's original intact.
  assert.doesNotThrow(()=>checkTaskMedia({...options,required:[],mediaBase:{scene,values:manual}},scene,manual));
  const shortened=structuredClone(scene);
  shortened.objects.find(n=>n.id==='cover').to=2;
  assert.throws(()=>checkTaskMedia({...options,required:[],mediaBase:{scene:shortened,values:manual}},scene,manual),/仅参考/);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(root,'vidbricks-project.json'))),doc.manifest);
});

test('节目介绍中作者建议的素材不强制出镜，用户未指定时能自由改用文字和图形',async t=>{
  const {draft}=await open(t,{prompt:'做一张双语节目介绍卡'});
  await draft.execute('video_begin',{prompt:'作者提议使用插画',required:['gel-1.svg']});
  const {mediaBindings}=JSON.parse((await draft.execute('video_task',{})).content[0].text);
  assert.equal(mediaBindings[0].source,'agent');
  assert.equal(mediaBindings[0].userRequired,false);
  await write(draft,{kind:'text',id:'title',text:'海岸 Coast',pivot:[320,180],size:[250,70]},
    {kind:'ellipse',id:'sun',pivot:[120,135],size:[65,65]});
  assert.ok(draft.snapshot().next);
  assert.equal(draft.snapshot().issue,undefined);
  const verified=await draft.execute('video_verify',{});
  assert.ok(!verified.isError,verified.content[0].text);
});

test('采用后手动换成曾仅作参考的原件并调时，重开后只改标题，导出保留手调',async t=>{
  const original='gel-0.svg',replacement='gel-2.svg';
  const {draft,root}=await open(t,{prompt:'制作色彩说明',required:[original],referenceOnly:[replacement],
    settings:{width:320,height:180,fps:24,seconds:1}});
  await write(draft,{...picture(original),pivot:[90,90],to:14},
    {kind:'text',id:'heading',text:'A',pivot:[215,90],size:[100,54]});
  const result=await draft.execute('video_verify',{});
  assert.ok(!result.isError,result.content[0].text);
  const {next,issue}=draft.snapshot();
  assert.equal(issue,undefined);
  const scene=next.manifest.compositions[0],id=scene.id;
  const bind=doc=>validateProject(schema(doc.manifest),doc.manifest,doc.values).get(id);
  const hand=replaceMedia({current:next,bound:bind(next),frame:0},scene,['cover'],{path:replacement,kind:'image'});
  hand.values=shiftSelection(hand.manifest.compositions[0],hand.values,['cover'],3);
  const manifest=path.join(root,'vidbricks-project.json'),refine=path.join(root,'vidbricks-refine.json');
  saveJson(manifest,hand.manifest);
  saveJson(refine,hand.values);
  const reopened={manifest:readJson(manifest),values:readJson(refine)};
  assert.equal(bind(reopened).graph.nodes.get('cover').start,3);
  const follow=await createAgentDraft({root,id,doc:reopened,prompt:'只改标题',signal:t.signal,
    scope:{kind:'selection',ids:['heading']}});
  t.after(()=>follow.close());
  await follow.execute('studio_preview',{revision:follow.context.revision,operations:[{op:'text',id:'heading',value:'B'}]});
  const edited=follow.snapshot();
  assert.equal(edited.issue,undefined);
  assert.equal(edited.next.values.content.heading.text,'B');
  assert.equal(edited.next.values.content.cover.asset,replacement);
  assert.equal(bind(edited.next).graph.nodes.get('cover').start,3);
  saveJson(manifest,edited.next.manifest);
  saveJson(refine,edited.next.values);
  const raw=path.join(root,'export');
  await renderExport({directory:root,id,raw});
  const hashes=readJson(path.join(raw,'rgba-hashes.json'));
  assert.equal(hashes.length,24);
  assert.notEqual(hashes[2],hashes[3]);
  assert.equal(hashes[2],hashes[17]);
});

test('独立工程 MCP 允许作者修订用料选择，验收和应用均不升级为用户指定',async t=>{
  const root=fs.mkdtempSync(path.join(process.env.VIDBRICKS_HOME,'media-project-'));
  fixture(root,false);
  const server=makeMcpServer(root),client=new Client({name:'media-project',version:'1'});
  const [a,b]=InMemoryTransport.createLinkedPair();
  t.after(async()=>{await client.close();await server.close();});
  await Promise.all([server.connect(a),client.connect(b)]);
  async function call(name,args={}){
    const result=await client.callTool({name,arguments:args});
    assert.ok(!result.isError,result.content[0].text);
    return result;
  }
  await call('video_begin',{prompt:'导览入口',required:['gel-1.svg'],autoSound:false});
  const task=JSON.parse((await call('video_task')).content[0].text);
  assert.equal(task.mediaBindings[0].source,'agent');
  assert.equal(task.mediaBindings[0].userRequired,false);
  await call('video_write',{path:'scene.json',content:JSON.stringify({objects:[picture('gel-0.svg')]})});
  await call('video_verify');
  await call('video_proposal');
  await call('video_apply');
  const scene=JSON.parse(fs.readFileSync(path.join(root,'vidbricks-project.json'))).compositions[0];
  assert.equal(scene.objects.find(n=>n.id==='cover').content.asset.default,'gel-0.svg');
  assert.equal(scene.requiredAssets,undefined);
  assert.throws(()=>checkTaskMedia({required:['gel-1.svg']},scene),/未使用指定素材/);
});
