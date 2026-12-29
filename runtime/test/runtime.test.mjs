import {legacyEngine} from '../../src/legacy-identity.mjs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {registerHooks} from 'node:module';
import {prepare,publishPreview} from '../host.mjs';
import {root,bundle,digestInputManifest} from '../build.mjs';
import {audit} from '../rights.mjs';
import {assetUrl,selectScene} from '../src/scene.mjs';
import {listMedia} from '../media-library.mjs';
import {taskMedia} from '../../src/task-media.mjs';
import {assertCodeVideoRuntimeInputsParity} from '../../src/code-video-pipeline.mjs';
import {renderStream} from '../../scripts/render/frame-pipeline.mjs';

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'独立预览 '));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  for (const f of ['public','vidbricks-project.json','vidbricks-refine.json'])
    fs.cpSync(path.join(root,f),path.join(dir,f),{recursive:true});
  return dir;
}

test('离线编辑和查看历史无需根目录依赖或启动原生连接',async()=>{
  const shared=new URL('../../src/',import.meta.url).href;
  const hooks=registerHooks({resolve(specifier,context,next){
    const result=next(specifier,context);
    if(context.parentURL?.startsWith(shared)){
      assert.ok(result.url.startsWith('node:')||specifier.startsWith('.'),
        context.parentURL+' → '+specifier);
    }
    assert.notEqual(result.url,shared+'agent-connection.mjs');
    return result;
  }});
  try{
    const {startEditor}=await import('../editor.mjs');
    assert.equal(typeof startEditor,'function');
    const {activityLog}=await import('../assistant-history.mjs');
    const log=activityLog();
    log.append({phase:'commentary',text:'索引已就绪 Bearer DEMO_ONLY'});
    log.append({phase:'tool',tool:'read asset',call:6,input:'private'});
    assert.deepEqual(log.rows,[{phase:'commentary',text:'索引已就绪 [redacted]'},
      {phase:'tool',tool:'read asset',call:6}]);
  }finally{hooks.deregister();}
});

test('scene selection, duration, independent entry, resource URLs and invalid mode combinations',async()=>{
  const {job,inputs,script} = await prepare();
  assert.deepEqual(job.scene,{id:'LayeredScene',width:640,height:360,fps:30,duration:90});
  assert(inputs.includes('src/Stage.tsx') && inputs.includes('src/index.tsx'));
  assert(!inputs.some(file=>new RegExp(String.raw`starter|legacy|node_modules/(?:${legacyEngine}|@${legacyEngine})/`).test(file)));
  assert(script.includes('Copyright (c) Meta Platforms, Inc. and affiliates.'));
  for (const pkg of ['react@19.3.1','react-dom@19.3.1','scheduler@0.28.0']) assert(script.includes(pkg));
  assert.equal(assetUrl('图 片/1.svg'),'/assets/%E5%9B%BE%20%E7%89%87/1.svg');
  assert.throws(()=>assetUrl('../image.png'));
  const plan = job.manifest;
  assert.throws(()=>selectScene({...plan,runtimeVersion:2},job.scene.id),/版本/);
  assert.throws(()=>selectScene({...plan,entry:'src/index.jsx'},job.scene.id),/入口/);
  assert.throws(()=>selectScene(plan,'unknown'),/找不到合成/);
  for (const opts of [{mode:'export',draft:{}},{mode:'export',only:'scene:title'},
    {mode:'preview',only:'scene:title'},{mode:'check',only:'missing'},{timeoutMs:-1}])
    await assert.rejects(prepare(opts));
  for (const key of ['width','height','fps','duration']) {
    const copy=structuredClone(plan);
    copy.compositions[0][key]=0;
    assert.throws(()=>selectScene(copy,job.scene.id),/尺寸/);
  }
});

test('preview draft and frozen export read different revisions, resources never read lazily from disk',async t=>{
  const directory = fixture(t);
  const draft = {positions:{},landings:{},content:{'scene:title':{text:'草稿'}}};
  const preview = await prepare({directory,draft});
  const saved = await prepare({directory,mode:'export'});
  draft.content['scene:title'].text='后来';
  assert.equal(preview.job.values.content['scene:title'].text,'草稿');
  assert.equal(saved.job.values.content,undefined);
  fs.writeFileSync(path.join(directory,'vidbricks-refine.json'),JSON.stringify(draft));
  fs.unlinkSync(path.join(directory,'public/artwork/night.svg'));
  const out = path.join(directory,'预览');
  publishPreview(saved,out);
  assert.throws(()=>publishPreview(saved,out),/EEXIST/);
  assert.match(fs.readFileSync(path.join(out,'assets/artwork/night.svg'),'utf8'),/<svg/);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(out,'input.json'))).values,saved.job.values);
  await assert.rejects(prepare({directory}),/night.svg.*LayeredScene.*scene:artwork/);
});

test('a new dependency or an unreviewed license blocks the build without touching installed packages',async t=>{
  const dir = fixture(t);
  const copy = path.join(dir,'runtime');
  fs.mkdirSync(copy);
  for (const file of ['package.json','package-lock.json','licenses'])
    fs.cpSync(path.join(root,file),path.join(copy,file),{recursive:true});
  const reviewed = JSON.parse(fs.readFileSync(path.join(copy,'licenses/reviewed.json')));
  for (const key of Object.keys(reviewed.runtime.declarations)) {
    fs.mkdirSync(path.dirname(path.join(copy,key)),{recursive:true});
    fs.copyFileSync(path.join(root,key),path.join(copy,key));
  }
  const notice=path.join(copy,'node_modules/typescript/ThirdPartyNoticeText.txt');
  const license=path.join(copy,'node_modules/react/LICENSE');
  fs.unlinkSync(notice);
  assert.throws(()=>audit('runtime',dir),/ThirdPartyNoticeText/);
  fs.writeFileSync(license,'MIT');
  assert.throws(()=>audit('runtime',dir),/LICENSE/);
  fs.unlinkSync(license);
  assert.throws(()=>audit('runtime',dir),/react\/LICENSE/);
  fs.appendFileSync(path.join(copy,'package-lock.json'),' ');
  assert.throws(()=>audit('runtime',dir),/锁文件/);
  const file = path.join(dir,'bad.js');
  fs.writeFileSync(file,"import '@"+legacyEngine+"/unavailable';");
  await assert.rejects(bundle(file),/不支持的运行时依赖/);
});

test('工作区媒体清单可在同一入口包含字体资源',async t=>{
  const directory=fixture(t);
  fs.mkdirSync(path.join(directory,'public/Media'),{recursive:true});
  fs.writeFileSync(path.join(directory,'public/Media/标题.woff2'),Buffer.from('font-fixture'));
  const manifest=JSON.parse(fs.readFileSync(path.join(directory,'vidbricks-project.json'),'utf8'));
  assert(!listMedia(directory,manifest).some(file=>file.path==='Media/标题.woff2'));
  const files=listMedia(directory,manifest,{fonts:true});
  assert.equal(files.find(file=>file.path==='Media/标题.woff2')?.kind,'font');
  assert(taskMedia(directory,manifest,{prompt:'使用本地字体'}).some(file=>file.path==='Media/标题.woff2'));
});


test('代码视频运行时记录 bundle 输入摘要并拒绝输入漂移',async t=>{
  const firstDirectory=fixture(t),secondDirectory=fixture(t);
  for(const directory of [firstDirectory,secondDirectory]){
    fs.mkdirSync(path.join(directory,'src'),{recursive:true});
    fs.writeFileSync(path.join(directory,'src/art.tsx'),'export default {};\n');
    const manifest=JSON.parse(fs.readFileSync(path.join(directory,'vidbricks-project.json'),'utf8'));
    manifest.art='src/art.tsx';
    fs.writeFileSync(path.join(directory,'vidbricks-project.json'),JSON.stringify(manifest));
  }
  fs.appendFileSync(path.join(secondDirectory,'src/art.tsx'),'\n// independent project source revision\n');
  const first=await prepare({directory:firstDirectory});
  const firstAgain=await prepare({directory:firstDirectory});
  const second=await prepare({directory:secondDirectory});
  assert.match(first.job.pipeline.runtimeInputs.digest,/^[a-f\d]{64}$/i);
  assert.deepEqual(first.job.pipeline.runtimeInputs.inputs,first.inputs);
  assert.equal(first.job.pipeline.runtimeInputs.digest,firstAgain.job.pipeline.runtimeInputs.digest);
  assert.notEqual(first.job.pipeline.runtimeInputs.digest,second.job.pipeline.runtimeInputs.digest);
  assert.doesNotThrow(()=>assertCodeVideoRuntimeInputsParity(first.job.pipeline,firstAgain.job.pipeline));
  const drifted={...first.job.pipeline,runtimeInputs:{...first.job.pipeline.runtimeInputs,digest:'0'.repeat(64)}};
  assert.throws(()=>assertCodeVideoRuntimeInputsParity(first.job.pipeline,drifted),/源码输入不一致/);
  await assert.rejects(renderStream({job:first.job,inputs:[...first.inputs,'src/drifted.tsx']}),/运行时输入清单已变化/);
  const inputs={'drawing:src/card.tsx':{bytes:3,imports:[]}};
  const sources=new Map([['src/card.tsx','abc']]);
  const original=digestInputManifest(inputs,sources);
  sources.set('src/card.tsx','abd');
  const changed=digestInputManifest(inputs,sources);
  assert.notEqual(original,changed);
  assert.match(original,/^[a-f\d]{64}$/i);
});
