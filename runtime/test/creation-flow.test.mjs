import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {hash,saveJson} from '../../src/files.mjs';
import {indexQueries,limitReads,queryBudget,queryContext} from '../../src/creation-query.mjs';
import {computeTool} from '../../src/scene-compute.mjs';
import {appendTool} from '../../src/scene-append.mjs';
import {patchTool} from '../../src/scene-patch.mjs';
import {requestPiText,resolvePi} from '../../test/legacy/pi.mjs';
import {completeSound} from '../video-sound.mjs';
import {arrange} from '../agent-sound.mjs';
import {normalizeSounds} from '../creation-sound.mjs';
import {compileScene} from '../agent-scene.mjs';
import {settings} from './creation-case.mjs';

function workspace(t){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'vb-flow-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  return dir;
}

test('批量制作独立可编辑图层，局改可见，旧版本和宿主访问被拒绝',async t=>{
  const dir=workspace(t),file=path.join(dir,'scene.json');
  saveJson(path.join(dir,'.studio.json'),{settings});
  const writer={execute:(_,o)=>fs.writeFileSync(file,o.content)};
  const tool=computeTool(dir,writer,appendTool(dir,writer),patchTool(dir,writer));
  const call=(mode,expression,revision)=>tool.execute('',{mode,expression,revision});
  await call('append','map(1008,i=>({id:"point-"+i,kind:"ellipse",size:[6,6],pivot:[10+i%42*14,10+floor(i/42)*14]}))');
  const revision=hash(fs.readFileSync(file,'utf8'));
  await call('patch','({patches:[{id:"point-1007",changes:{size:[8,8]}}]})',revision);
  const doc=JSON.parse(fs.readFileSync(file));
  assert.equal(doc.objects.length,1008);
  assert.deepEqual(queryContext(dir,{id:'point-1007',fields:['size']}),{size:[8,8]});
  assert.equal(compileScene(doc,{id:'Test',files:[],settings}).scene.objects.length,1008);
  await assert.rejects(call('replace','scene',revision),/工作稿已变化/);
  const sample=await call('inspect','[settings.width,round(sin(pi/2)),scene.objects.length]');
  assert.deepEqual(JSON.parse(sample.content[0].text),[640,1,1008]);
  const batch=await call('inspect','((cells)=>{const waves=[{id:1},{id:2}];return waves.flatMap(({id})=>cells.map(([x,y],j)=>({id:"t-"+id+"-"+j,pivot:[x,y]}))).concat(Array.from({length:2},(_,i)=>({id:"deco-"+i}))) })([[120,820],[288,820]])');
  const rows=JSON.parse(batch.content[0].text);
  assert.equal(rows.length,6);
  assert.deepEqual(rows[3],{id:'t-2-1',pivot:[288,820]});
  assert.equal(rows[5].id,'deco-1');
  await assert.rejects(call('append','((cells)=>[].concat(cells)([[120,820]])'),/此处.*未写入/);
  await assert.rejects(call('append','map(4,i=>({motion:{opacity:50+50*sin((f+i*40)/12)}}))'),/未知变量 f.*逐帧公式.*未写入/);
  const order=await call('inspect','((k)=>[k.sort((a,b)=>a.f-b.f).map(x=>x.f),k.toReversed().map(x=>x.f),k[0].f])([{f:630},{f:616},{f:630}])');
  assert.deepEqual(JSON.parse(order.content[0].text),[[616,630,630],[630,616,630],630]);
  await assert.rejects(call('inspect','[1,2].sort((a,b)=>process.env)'),/未知变量/);
  const formula=await call('inspect','map(2,i=>({motion:{opacity:"50+50*sin((f+"+i*40+")/12)"}}))');
  assert.equal(JSON.parse(formula.content[0].text)[1].motion.opacity,'50+50*sin((f+40)/12)');
  for(const exp of ['(()=>{const q=process.env;return q})()','([1].map(i=>i)).concat(scene.constructor)','process.env','import("fs")','scene.constructor','scene["__proto__"]','12/0'])
    await assert.rejects(call('replace',exp),/未知变量|不支持|禁止|有限/);
  assert.deepEqual(JSON.parse(fs.readFileSync(file)),doc);
});

test('同一任务恢复时列出原始冲突和允许的素材记录，不沿用旧草稿或虚增新调用',async()=>{
  const {priorMedia,productionEvidence}=await import('../production-evidence.mjs');
  const {continuation}=await import('../../test/legacy/runtime/creation-stages.mjs');
  const {evidenceLedger}=await import('../../src/agent-feedback.mjs');
  const files=[{path:'game.mp4',reference:true},{path:'cue.wav'}];
  const source={asset:'game.mp4',revision:'v',frames:[14,87,202,375]};
  const audio={asset:'cue.wav',revision:'m',from:0,to:1};
  const past={previous:{sources:[source]},sources:[source,{asset:'outside.png'}],drafts:[{frames:[12]}],audio:[audio,{layer:'test'}]};
  const old=priorMedia(files,past);
  assert.deepEqual(old,{sources:[source],audio:[audio]});
  const program={objects:[{id:'t-2-0',kind:'group',from:610,to:709,keys:[{f:630},{f:616}]}]};
  const facts=productionEvidence(files,program,{},evidenceLedger(),old);
  assert.equal(facts.counts.frameImages,0);
  assert.equal(facts.referenced[0].evidence,'unseen');
  assert.deepEqual(facts.previous,old);
  const prompt=continuation({program,stage:{name:'scene'},settings:{seconds:59,fps:30},report:{observations:past},interruption:'ECONNRESET'});
  assert.match(prompt,/t-2-0.*616.*630/);
  assert.match(prompt,/ECONNRESET/);
});

test('工具读取按版本更新，累计调用和字节只做统计',async t=>{
  const dir=workspace(t);
  indexQueries(dir,[],1000,{calls:0,bytes:0});
  let text='文'.repeat(3000);
  const tool=limitReads(dir,{name:'video_context',execute:()=>({content:[{type:'text',text}]})});
  for(let i=0;i<150;i++)assert.equal((await tool.execute('',{})).content[0].text,text);
  const ifRevision=hash(text);
  assert(JSON.parse((await tool.execute('',{ifRevision})).content[0].text).unchanged);
  text+='更新';
  assert.equal((await tool.execute('',{ifRevision})).content[0].text,text);
  assert(queryBudget(dir).bytes>1e6);
  assert.equal(queryBudget(dir).calls,152);
});

test('长时间轴上所有动作都有音效与独立重音，跨分钟不回绕，多声部按原样拆分',t=>{
  const config={settings:{...settings,seconds:125},brief:'制作消除广告，所有动作逐次卡点',casualAd:true,files:[]};
  const frames=[...Array.from({length:90},(_,i)=>12+i*2),1811,3721];
  const doc={objects:[{id:'panel',kind:'rectangle'}],events:frames.map((base,i)=>({id:'event-'+i,base}))};
  const filled=completeSound(doc,config);
  assert.deepEqual(filled.objects.filter(n=>n.role==='sfx').map(n=>n.from),frames);
  const beats=filled.objects.filter(n=>n.id.startsWith('vb-accent')).flatMap(n=>
    n.sound.tracks[0].notes.map(([beat])=>n.from+Math.round(beat*30*60/n.sound.bpm)));
  assert.deepEqual(beats,frames);
  assert.deepEqual(completeSound(filled,config),filled);
  const tracks=Array.from({length:40},(_,i)=>({wave:'sine',notes:[[0,.1,40+i,.01]]}));
  const program=normalizeSounds({objects:[{id:'harmony',kind:'audio',sound:{kind:'sfx',tracks}}]});
  const result=arrange(program,config);
  assert.equal(result.split.get('harmony').length,40);
  assert.equal(result.sounds.size,40);
});

test('离线 Pi 在窗口溢出后压缩并在输出截断后继续，保留任务、原图和已有进度',async t=>{
  const cwd=workspace(t),executable=path.join(cwd,'offline.cjs');
  fs.writeFileSync(executable,`
if(process.argv.includes('--version')){console.log('1.10.0');process.exit(0)}
const send=v=>console.log(JSON.stringify(v)),model={provider:'offline',id:'test',input:['text','image']};
let n=0,compressed=false;
require('node:readline').createInterface({input:process.stdin}).on('line',line=>{
 const r=JSON.parse(line);
 const data=r.type==='get_state'?{model}:r.type==='get_available_models'?{models:[model]}:{disposition:'started'};
 send({type:'response',id:r.id,success:true,data});
 if(r.type==='compact')compressed=true;
 if(r.type!=='prompt')return;
 const ok=n===0?r.images.length===15:n===1?compressed&&r.message.includes('video_task')&&!r.images:r.message.includes('video_append');
 const stopReason=n===0?'error':n===1?'length':'stop';
 send({type:'message_end',message:{role:'assistant',stopReason,errorMessage:ok?'context length exceeded':'invalid input',content:[{type:'text',text:ok?'ready':'bad'}]}});
 send({type:'agent_settled'});n++;
});`);
  assert.equal(resolvePi(executable).prefix[0],fs.realpathSync(executable));
  const output=await requestPiText({executable,cwd,studio:true,prompt:'题材无关的制作要求',
    model:'offline/test',images:Array(15).fill({type:'image',data:'AA==',mimeType:'image/png'}),signal:AbortSignal.timeout(10000)});
  assert.equal(output,'ready');
});
