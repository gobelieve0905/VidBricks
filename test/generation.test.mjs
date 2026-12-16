import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {test} from 'node:test';
import register from '../src/generation-tools.mjs';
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
