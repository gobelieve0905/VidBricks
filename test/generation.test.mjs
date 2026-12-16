import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {test} from 'node:test';
import register from '../src/generation-tools.mjs';
import {generationPrompt, guides, videoGuide} from '../src/video-guide.mjs';
import {validateRefinement} from '../src/refine-store.mjs';
import {formatModel} from '../src/models.mjs';

test('generation tools create nested arbitrary Remotion sources and do not restrict video genres or duration',async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'remotion-generation-tools-'));
  const before=process.cwd();
  process.chdir(root);
  t.after(()=>{process.chdir(before);fs.rmSync(root,{recursive:true,force:true});});
  const tools=new Map();register({registerTool:tool=>tools.set(tool.name,tool)});
  const write=(name,content)=>tools.get('video_write').execute('test',{path:name,content});
  await write('src/scenes/three-dimensional.jsx','export const durationInFrames = 30 * 60 * 60;\nexport const type = "three-dimensional scientific visualization";\n');
  await write('src/audio/soundtrack.js','export const soundtrack = "user-provided-audio.wav";\n');
  await write('src/scenes/three-dimensional.jsx','export const durationInFrames = 60 * 60 * 60;\n');
  assert.match(fs.readFileSync('src/scenes/three-dimensional.jsx','utf8'),/60 \* 60 \* 60/);
  await assert.rejects(()=>write('../outside.jsx','unsafe'),/relative path|outside/);
  assert.equal(fs.existsSync(path.join(root,'src/audio/soundtrack.js')),true);
});

test('refinement record count does not cap the number of edited shots or objects',()=>{
  const positions=Object.fromEntries(Array.from({length:1000},(_,i)=>[`scene:${i}`,[1,2]]));
  const timing=Object.fromEntries(Array.from({length:1000},(_,i)=>[`event:${i}`,36000]));
  assert.equal(Object.keys(validateRefinement({positions,landings:{},timing}).positions).length,1000);
});

test('built-in model picker labels ChatGPT/Codex account providers explicitly',()=>{
  assert.match(formatModel({id:'model',provider:'openai-codex'}),/ChatGPT \/ Codex/);
  assert.match(formatModel({id:'model',provider:'codex'}),/ChatGPT \/ Codex/);
  assert.match(formatModel({id:'model',provider:'openai'}),/OpenAI/);
});


test('generation loads only the skill; optional contracts can be fetched individually', async () => {
  const prompt=generationPrompt('只做三秒预览');
  assert.ok(prompt.includes(videoGuide('skill')));
  assert.ok(prompt.endsWith('只做三秒预览'));
  const tools=new Map();
  register({registerTool:tool=>tools.set(tool.name,tool)});
  const guide=document=>tools.get('video_guide').execute('doc',{document});
  for(const name of Object.keys(guides).filter(name=>name!=='skill')){
    const text=(await guide(name)).content[0].text;
    assert.equal(text,videoGuide(name));
    assert.ok(!prompt.includes(text));
  }
  await assert.rejects(()=>guide('../package.json'),/未知制作文档/);
});

test('two writes produce a checked single-layer composition without replacing the Studio runtime',async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'video-stage-'));
  fs.cpSync(new URL('../starter/',import.meta.url),root,{recursive:true});
  fs.writeFileSync(path.join(root,'package.json'),JSON.stringify({scripts:{studio:'agent studio',render:'remotion render',check:'agent check --layers'},dependencies:{remotion:'4','remotion-studio-agent':'file:vendor/agent.tgz'}}));
  const before=process.cwd();
  process.chdir(root);
  t.after(()=>{process.chdir(before);fs.rmSync(root,{recursive:true,force:true});});
  const tools=new Map();
  register({registerTool:tool=>tools.set(tool.name,tool)});
  const write=(name,content)=>tools.get('video_write').execute('test',{path:name,content});
  const check=()=>tools.get('video_check').execute('test',{});
  const title={id:'title',name:'标题',component:'Title',pivot:[320,180],scalable:true,content:{text:'日出'}};
  const scene={id:'LayeredScene',width:640,height:360,duration:72,fps:24,layerVersion:1,layerEntry:'src/Stage.jsx',objects:[title]};
  const manifest=()=>write('remotion-agent-project.json',JSON.stringify({positionVersion:2,contentVersion:1,entry:'src/index.jsx',compositions:[scene]}));
  await manifest();
  await write('src/art.jsx','import React from "react"; export default {Title:({text})=><div>{text}</div>};');
  assert.deepEqual(JSON.parse((await check()).content[0].text),{events:0,version:2,count:1,entry:'src/index.jsx',content:1});
  title.size=[200,0];
  await manifest();
  await assert.rejects(check,/size/);
  title.size=[200,50];
  await manifest();
  await write('src/index.jsx','export default {};');
  await assert.rejects(check,/registerRoot/);
});
