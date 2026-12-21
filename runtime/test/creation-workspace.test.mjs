import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import {fixture,example} from './creation-case.mjs';
import {studioAgent} from '../../test/legacy/runtime/studio-agent.mjs';
import {compileScene} from '../agent-scene.mjs';
import {replaceScene} from '../src/story.mjs';
import {videoGuide} from '../../src/video-guide.mjs';
import {editLayers} from '../../src/layers.mjs';

function inspectTools(cwd,first){
  const module=new URL('../../test/legacy/studio-generation-tools.mjs',import.meta.url).href;
  return JSON.parse(execFileSync(process.execPath,['--input-type=module','-e',`
    import register from ${JSON.stringify(module)};
    import assert from 'node:assert/strict';
    const tools=new Map();
    register({registerTool:t=>tools.set(t.name,t)});
    const run=async(name,args={})=>(await tools.get(name).execute('offline',args,new AbortController().signal)).content[0].text;
    const result={};
    for(const name of ['ls','video_resources','video_assets','video_check'])result[name]=await run(name);
    result.context=await run('video_context',{id:'gel-23',fields:['states'],from:0,to:10});
    if(${first})await assert.rejects(run('video_context',{id:'gel-24',fields:['keys']}));
    result.grep=await run('grep',{pattern:'gel-24'});
    result.find=await run('find',{pattern:'private'});
    assert.match(await run('grep',{path:'scene.json',pattern:'gel-23'}),/scene[.]json:[0-9]+ .*gel-23/);
    for(const path of ['../scene.json','/scene.json','.studio.json'])await assert.rejects(run('grep',{path,pattern:'gel'}));
    for(const path of ['previous.json','scene.json','vidbricks-project.json','vidbricks-refine.json'])
      result[path]=await run('read',{path});
    if(${first})for(const path of ['../scene.json','/scene.json','.studio.json'])
      await assert.rejects(run('video_read',{path}));
    await assert.rejects(run('write',{path:'vidbricks-project.json',content:'{}'}));
    console.log(JSON.stringify(result));
  `],{cwd,encoding:'utf8'}));
}

test('R5.1 首轮、补读、修复和复核只能看到 gel-23 及依赖，完整基线留在宿主',async t=>{
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'vb-scope-'));
  t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
  const body=fixture(directory,false);
  const program=example(false);
  const {scene}=compileScene(program,{...body,files:body.media,brief:''});
  body.doc=replaceScene(body.doc,body.id,scene);
  body.doc.values=editLayers(scene,body.doc.values,{'gel-24':{pivot:[112,88]}});
  fs.writeFileSync(path.join(directory,'public','private.svg'),'<svg/>');
  body.media.push({name:'private.svg',kind:'image',path:'private.svg'});
  body.prompt='仅将 gel-23 宽高改成 38 像素';
  body.strategy='project';
  body.library=[{path:'gel-0.svg',image:'/9j/QUJD',reference:true}];
  let attempts=0,checks=0;
  const folders=[];
  const result=await studioAgent({directory,state:{registry:new Map()},signal:AbortSignal.timeout(30000),
    invoke:async({cwd,studio,prompt,images,onWrite})=>{
      folders.push(cwd);
      assert.doesNotMatch(prompt,/gel-24|private.svg|hit.wav/);
      if(!studio){checks++;assert.ok(images.length>=2);return '{"pass":true}';}
      const read=inspectTools(cwd,!attempts);
      assert.doesNotMatch(JSON.stringify(read),/gel-24|private.svg|hit.wav/);
      assert.ok(JSON.parse(read.context).states.every(n=>n.f<10));
      assert.equal(read.grep,'No matches');
      assert.equal(read.find,'No matches');
      for(const name of ['previous.json','scene.json'])assert.deepEqual(JSON.parse(read[name]).objects.map(n=>n.id),['gel-23','float']);
      if(++attempts===1)return JSON.stringify({delta:{id:'gel-24',changes:{size:[38,38]}}});
      const edited=JSON.parse(read['scene.json']);
      edited.objects[0].size=[38,38];
      fs.writeFileSync(path.join(cwd,'scene.json'),JSON.stringify(edited));
      onWrite();
      return '已调整宽高';
    }},body,body.media,{}, {program,scene});
  assert.equal(attempts,2);
  assert.equal(checks,1);
  assert.ok(folders.every(dir=>!fs.existsSync(dir)));
  assert.deepEqual(result.scene.objects.find(n=>n.id==='gel-23').size,[38,38]);
  assert.ok(result.scene.objects.some(n=>n.id==='gel-24'));
});

test('T2.2 只换 gel-23 的图保留父组、选区、手调、共享关系、遮罩与指定素材',async t=>{
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'vb-scope-'));
  t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
  const body=fixture(directory,false);
  const {scene}=compileScene(example(false),{...body,files:body.media,brief:''});
  const mask={fields:['x'],lo:5,hi:9};
  scene.trackState={version:1,masks:{'gel-23':[mask]}};
  body.doc=replaceScene(body.doc,body.id,scene);
  body.doc.values.content={'gel-23':{asset:'gel-2.svg'}};
  body.files=['gel-0.svg'];
  body.selection=['gel-23'];
  body.prompt='只换 gel-23 的图，禁止烟花';
  body.production='author';
  const result=await studioAgent({directory,state:{registry:new Map()},signal:AbortSignal.timeout(20000),
    invoke:async({prompt,cwd})=>{
      assert(prompt.includes(videoGuide('skill')));
      assert.equal(JSON.parse(fs.readFileSync(path.join(cwd,'.instruction.json'),'utf8')).prompt,body.prompt);
      assert.doesNotMatch(prompt,/gel-24|playback:|hit.wav/);
      const data=JSON.parse(prompt.split('\n').find(n=>n.startsWith('{"brief"')));
      assert.equal(data.parent.id,'float');
      assert.deepEqual(data.local.selection,['gel-23']);
      assert.deepEqual(data.local.fields,['content.asset']);
      assert.deepEqual(data.local.manual['gel-23'].masks,[mask]);
      assert.equal(data.local.manual['gel-23'].content.asset,'gel-2.svg');
      assert.ok(data.local.shared.count>1);
      assert.ok(data.files.some(f=>f.required&&f.path==='gel-0.svg'));
      assert.match(JSON.stringify(data.prohibited),/烟花/);
      return JSON.stringify({delta:{id:'gel-23',changes:{content:{asset:{default:'gel-0.svg'}}}}});
    }},body,body.media,{});
  assert.equal(result.final.values.content['gel-23'].asset,'gel-0.svg');
  assert.equal(body.doc.values.content['gel-23'].asset,'gel-2.svg');
});
