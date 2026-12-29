import {copyStarter} from './starter-fixture.mjs';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {test} from 'node:test';
import {fileURLToPath} from 'node:url';
import register from './legacy/generation-tools.mjs';
import {generationPrompt} from './legacy/generation-prompt.mjs';
import {agentContract,guides,videoGuide} from '../src/video-guide.mjs';
import {validateRefinement} from '../src/refine-store.mjs';
import {formatModel} from './legacy/models.mjs';

test('generation tools create nested arbitrary drawing sources and do not restrict video genres or duration',async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'vidbricks-generation-tools-'));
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
  const guide=(document,page=1)=>tools.get('video_guide').execute('doc',{document,page});
  for(const name of Object.keys(guides).filter(name=>name!=='skill')){
    let text=(await guide(name)).content[0].text;
    const pages=text.match(/^Page 1 \/ (\d+)\n/);
    if(pages){
      text=text.slice(pages[0].length);
      for(let i=2;i<=Number(pages[1]);i++){
        const part=(await guide(name,i)).content[0].text;
        assert.ok(part.startsWith('Page '+i+' / '+pages[1]+'\n'));
        text+=part.slice(part.indexOf('\n')+1);
      }
    }
    assert.equal(text,videoGuide(name));
    assert.ok(!prompt.includes(text));
  }
  await assert.rejects(()=>guide('../package.json'),/未知制作文档/);
});

test('generation keeps local layer choices scoped and does not replace a natural-language global level',()=>{
  const instruction='全片 L2，片尾店名可改';
  const prompt=generationPrompt(instruction,{overrides:[' 第二镜头 / 杯子 = l3','第二镜头=L0','片尾=L1']});
  assert.ok(prompt.includes('{"局部":{"第二镜头/杯子":"L3","第二镜头":"L0","片尾":"L1"}}'));
  assert.ok(prompt.endsWith(instruction));
  assert.ok(!generationPrompt(instruction).includes('分层偏好（'));
  for (const level of ['L0','L1','L2','L3']) {
    const explicit=generationPrompt(instruction,{level:level.toLowerCase(),overrides:['背景=L0']});
    assert.ok(explicit.includes(JSON.stringify({全片:level,局部:{背景:'L0'}})));
  }
});

test('generation rejects invalid levels, empty paths and duplicate local choices before creating a project',t=>{
  assert.throws(()=>generationPrompt('预览',{level:'L4'}),/分层等级/);
  for (const invalid of ['背景','背景=L4','=L0','镜头//杯子=L3','背景=','背景=L1=L2','背景\n标题=L0']) {
    assert.throws(()=>generationPrompt('预览',{overrides:[invalid]}),/layer-override|分层等级/);
  }
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'vidbricks-layer-preferences-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const root=path.join(dir,'sample');
  const cli=fileURLToPath(new URL('../bin.mjs',import.meta.url));
  const result=spawnSync(process.execPath,[cli,'generate',root,'--vidbricks-project','--prompt','预览','--layer-level=L1',
    '--layer-override','镜头 / 杯子=L3','--layer-override=镜头/杯子=L0'],{encoding:'utf8'});
  assert.equal(result.status,1);
  assert.match(result.stderr,/重复的局部分层范围/);
  assert.equal(fs.existsSync(root),false);
});

test('two writes produce a checked single-layer composition without replacing the Studio runtime',async t=>{
  // esbuild remembers its cwd when first imported. Keep its service outside
  // the disposable project so Windows can remove the project after the test.
  await import('../runtime/build.mjs');
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'video-stage-'));
  copyStarter(root);
  fs.writeFileSync(path.join(root,'package.json'),JSON.stringify({scripts:{studio:'agent studio',render:'vidbricks render',check:'agent check --layers'},dependencies:{'vidbricks':'file:vendor/agent.tgz'}}));
  const before=process.cwd();
  process.chdir(root);
  t.after(()=>{process.chdir(before);fs.rmSync(root,{recursive:true,force:true});});
  const tools=new Map();
  register({registerTool:tool=>tools.set(tool.name,tool)});
  const write=(name,content)=>tools.get('video_write').execute('test',{path:name,content});
  const check=()=>tools.get('video_check').execute('test',{});
  const title={id:'title',name:'标题',component:'Caption',pivot:[320,180],scalable:true,content:{text:'日出'}};
  const scene={id:'LayeredScene',width:640,height:360,duration:72,fps:24,layerVersion:1,layerEntry:'src/Stage.tsx',objects:[title]};
  const manifest=()=>write('vidbricks-project.json',JSON.stringify({runtimeVersion:1,art:'src/art.tsx',
    components:[{name:'Caption',version:1,props:{},content:{text:{type:'text',label:'文案',editable:true}}}],
    componentVersions:{Caption:1},positionVersion:2,contentVersion:1,entry:'src/index.tsx',compositions:[scene]}));
  await manifest();
  await write('src/art.tsx','import React from "react"; export default {Caption:({text}:{text:string})=><div>{text}</div>};');
  assert.deepEqual(JSON.parse((await check()).content[0].text),{events:0,version:2,count:1,entry:'src/index.tsx',content:1});
  title.size=[200,0];
  await manifest();
  await assert.rejects(check,/size/);
  title.size=[200,50];
  await manifest();
  scene.layerEntry='src/another.tsx';await manifest();
  await assert.rejects(check,/Stage/);
  scene.layerEntry='src/Stage.tsx';await manifest();
  await write('src/art.tsx','import {unknown} from "unsupported"; export default {Caption:unknown}');
  await assert.rejects(check,/未支持依赖/);
  await write('src/art.tsx',"export const load=()=>import('./components/Ribbon'); export default {Caption:()=>null};");
  await assert.rejects(check,/动态导入/);
});

test('生成入口原样保留不指定规格的需求，未选择 Agent 时不创建工程',async t=>{
  const {userBrief}=await import('../src/video-guide.mjs');
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'vidbricks-specs-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const root=path.join(dir,'sample');
  const cli=fileURLToPath(new URL('../bin.mjs',import.meta.url));
  for(const brief of ['制作竖屏广告','制作视频 12 秒','制作视频 1280×720']){
    assert.equal(userBrief(brief),brief);
    const result=spawnSync(process.execPath,[cli,'generate',root,'--prompt',brief],{encoding:'utf8',
      env:{...process.env,VIDBRICKS_HOME:dir,VIDBRICKS_AGENT:'',VIDBRICKS_PI:''}});
    assert.notEqual(result.status,0);
    assert.match(result.stderr,/选择本机 Agent/);
    assert(!fs.existsSync(root));
  }
  assert.doesNotMatch(videoGuide('skill'),/生成前必问/);
});

test('生成和精修都保留指定原件与备选素材的区别，素材匹配不等于用户指定',()=>{
  for(const guide of [videoGuide('skill'),agentContract()]){
    assert.match(guide,/mediaBindings.*路径.*版本.*用途.*来源/);
    assert.match(guide,/必用原件入片/);
    assert.match(guide,/仅参考可看不入片/);
    assert.match(guide,/排除项不用/);
    assert.match(guide,/备选素材和预设可不用/);
    assert.doesNotMatch(guide,/直接使用素材库中匹配的原件/);
  }
  for(const brief of ['图解恒星的形成，不使用预设。','片头使用指定原声，装帧图仅参考。']){
    const prompt=generationPrompt(brief);
    assert.ok(prompt.endsWith(brief));
    assert.ok(prompt.includes(agentContract()));
  }
});
