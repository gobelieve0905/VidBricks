// Synthetic inputs only. Compare against independently computed coordinates
// and pixel values, never against an aesthetic reference or an AI score.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {PNG} from 'pngjs';
import {withPage} from '../../scripts/render/browser.mjs';
import {saveJson} from '../../src/files.mjs';
import {generationPrompt} from '../../test/legacy/generation-prompt.mjs';
import {videoGuide} from '../../src/video-guide.mjs';
import {fixture,settings} from './creation-case.mjs';
import {creationPrompt} from '../creation-context.mjs';
import {creationIntent} from '../creation-intent.mjs';
import {compileScene} from '../agent-scene.mjs';
import {ask} from '../assistant-request.mjs';
import {replaceScene} from '../src/story.mjs';
import {openProject,saveProject} from '../src/project.mjs';
import {scopeFor,describeScope,proposal} from '../src/guard.mjs';
import {prepare} from '../host.mjs';

test('Skill 和 App 都允许原创自绘、直接整片和用户指定的合层或分层',()=>{
  const brief='保留空白和静音。微光合为一层，文字与倒影分开。TSX 与 Canvas 任意混合。';
  const external=generationPrompt(brief),intent=creationIntent({prompt:brief});
  const app=creationPrompt({brief,settings,intent,id:'Art',files:[]},{},[],[]);
  assert.equal(JSON.parse(app.split('\n').at(-1)).brief,brief);
  assert(external.endsWith(brief));
  for(const guide of [external.slice(0,-brief.length),app.split('\n').slice(0,-1).join('\n')]){
    for(const rule of [/TSX/,/Canvas/,/整片|完整影片/,/用户.{0,12}审美|审美.{0,12}用户/,/合层/,/混音.{0,8}整轨/,/声部.{0,18}独立/])
      assert.match(guide,rule);
  }
  for(const guide of [external,app,...['workflow','authoring','motion','editability','grouping'].map(videoGuide)])
    assert.doesNotMatch(guide,/(?:必须|务必|强制)(?:先)?(?:让用户)?确认分镜|(?:禁止|不得|不允许)(?:使用)?(?:自绘|TSX|Canvas)|(?:仅限|只能使用|必须使用)内置(?:预设|模板|样式)/i);
  const [draft,native]=[...videoGuide('authoring').matchAll(/```json\s+([^]*?)```/g)].map(m=>JSON.parse(m[1]));
  assert(draft.objects.length>0);
  assert.equal(draft.compositions,undefined);
  assert(native.compositions[0].objects.length>0);
});

function unpack(input){
  const {common,templates,keyTracks,assetLists,scope,objects,conversation,...rest}=input;
  const restored=objects.map(({template,assetList,keyDefaults,keyTrack,keys,...row})=>{
    if(keyTrack!==undefined){
      const [names,...frames]=keyTracks[keyTrack];
      keys=frames.map(values=>Object.fromEntries(names.map((key,i)=>[key,values[i]])));
    }
    return {...common,...templates?.[template],...row,
      ...(assetList===undefined?{}:{assets:assetLists[assetList]}),
      ...(keys?{keys:keys.map(key=>({...keyDefaults,...key}))}:{})};
  });
  return {...rest,objects:restored,scope:{ids:restored.map(o=>o.id),...scope},
    conversation:conversation.map(turn=>Object.fromEntries(Object.entries(turn).map(([key,value])=>
      [key,value?.sameAs?conversation[value.sameAs-1][key]:value])))};
}

async function render(directory,mode){
  const frames=[];
  await withPage(await prepare({directory,mode}),async({page})=>{
    for(let f=0;f<24;f++){
      await page.evaluate(at=>window.seekFrame(at),f);
      frames.push(PNG.sync.read(await page.screenshot({type:'png'})).data);
    }
  });
  return frames;
}

test('完整请求压缩、单帧差量、编辑器保存重开、预览和导出逐像素闭环',async t=>{
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'vb-fidelity-'));
  t.after(()=>fs.rmSync(directory,{recursive:true,force:true,maxRetries:3}));
  const {doc,id}=fixture(directory,false);
  const keys=Array.from({length:24},(_,f)=>({f,x:f%3,y:.25,ease:f===8?[.2,.1,.4,.6]:'linear'}));
  const program={objects:[{id:'bg',kind:'rectangle',size:[320,320],props:{tint:'#000000',radius:0}},
    {id:'dot-{i}',repeat:64,kind:'rectangle',pivot:['20+40*(i%8)','20+40*floor(i/8)'],
      size:[12,12],props:{tint:'#ff0000',radius:0},keys}]};
  const {scene}=compileScene(program,{id,brief:'独立的方块',files:[],settings:{width:320,height:320,fps:24,seconds:1,count:1}});
  const initial=replaceScene(doc,id,scene);
  saveJson(path.join(directory,'vidbricks-project.json'),initial.manifest);
  const {registry}=await prepare({directory});
  const saved=openProject(directory,registry);
  const scope=scopeFor(scene,saved.values,{kind:'all'},9);
  const instruction='只将 dot-18 源帧 9 的 X 偏移改为 9.5 像素。其余实例、关键帧和缓动不变。';
  const conversation=[true,false,true].map(accepted=>({prompt:instruction.repeat(4),accepted}));
  const input={instruction,scope,objects:describeScope(scene,saved.values,scope,9),conversation};
  const raw=JSON.stringify(input),operations=[{id:'dot-18',op:'layer',value:{keyEdits:[{f:9,x:9.5}]}}];
  let calls=0;
  const edit=await ask({signal:t.signal,invoke:async({prompt})=>{
    calls++;
    const wire=JSON.parse(prompt.split('\n').at(-1));
    assert.deepEqual(unpack(wire),JSON.parse(raw));
    assert(Buffer.byteLength(prompt)<Buffer.byteLength(raw)/2,'重复数据重新占据大部分请求');
    return JSON.stringify({operations});
  }},'',input,answer=>proposal(registry,saved,id,9,scope,answer.operations));
  assert.equal(calls,1);
  assert.equal(JSON.stringify(input),raw);
  assert.deepEqual(edit.affected,['dot-18']);
  assert.deepEqual(JSON.parse(edit.changes[0].after).map(k=>[k.f,k.x]),[[9,9.5]]);
  const before=await render(directory,'export');
  saveProject(directory,registry,{revision:saved.revision,values:edit.next.values});
  const reopened=openProject(directory,registry);
  const expected=structuredClone(input.objects);
  const target=expected.find(n=>n.id==='dot-18');
  target.keys[9].x=target.offset[0]=9.5;
  target.pivot[0]+=9.5;
  assert.deepEqual(describeScope(scene,reopened.values,scope,9),expected);
  const preview=await render(directory,'preview'),output=await render(directory,'export');
  for(let f=0;f<24;f++){
    assert.ok(preview[f].equals(output[f]),'预览与导出不一致 '+f);
    assert.equal(output[f].equals(before[f]),f!==9,'改错帧或无响应 '+f);
  }
  const red=(data,x)=>data[(100*320+x)*4];
  assert.equal(red(before[9],96),255);
  assert.equal(red(output[9],96),0);
  assert.equal(red(before[9],110),0);
  assert.equal(red(output[9],110),255);
  for(let y=0;y<320;y++)for(let x=0;x<320;x++){
    if(x>=94&&x<116&&y>=94&&y<107)continue;
    const i=(y*320+x)*4;
    assert.equal(output[9].readUInt32LE(i),before[9].readUInt32LE(i),'非目标像素 '+x+','+y);
  }
});
