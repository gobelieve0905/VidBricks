import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {prepareDecomposition,probeDecompositionSource} from '../src/decomposition.mjs';
import {checkDesktopProject} from '../src/migration.mjs';
import {schema} from '../runtime/src/schema.mjs';
import {openProject,saveProject} from '../runtime/src/project.mjs';

const repo=path.resolve(import.meta.dirname,'..');
const source=path.join(repo,'qa','render-speed','preset-veryfast.mp4');
const {version}=JSON.parse(fs.readFileSync(path.join(repo,'package.json')));

function digest(file) {
  return createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

async function packStub(args,cwd,env) {
  assert.deepEqual(args.slice(0,2),['pack','--ignore-scripts']);
  fs.writeFileSync(path.join(env.npm_config_pack_destination,`vidbricks-${version}.tgz`),'offline fixture');
}

test('真实视频拆解工程可在跨平台路径中检查、保存并重开',async t=>{
  if(!fs.existsSync(source))return t.skip('缺少真实视频 fixture');
  const parent=fs.mkdtempSync(path.join(os.tmpdir(),'VidBricks P2 跨平台 '));
  t.after(()=>fs.rmSync(parent,{recursive:true,force:true}));
  const root=path.join(parent,'工程副本 with spaces');
  const analysisBase=path.join(parent,'analysis inputs');
  fs.mkdirSync(path.join(analysisBase,'Media'),{recursive:true});
  fs.writeFileSync(path.join(analysisBase,'Media','logo.svg'),'<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><rect width="40" height="40" fill="#35a"/></svg>');
  const metadata=probeDecompositionSource(source);
  const frameCount=Math.max(1,Math.round(metadata.duration*metadata.fps));
  const analysis={provider:'platform-fixture',sourceDigest:digest(source),elements:[{
    id:'platform-title',name:'跨平台标题',kind:'text',text:'保存后重开',color:'#ffffff',bbox:[20,20,200,40],sourceFrameRange:[0,frameCount]
  },{
    id:'platform-logo',name:'跨平台标志',kind:'image',asset:'Media\\logo.svg',bbox:[240,20,40,40],sourceFrameRange:[0,frameCount]
  }]};
  const result=await prepareDecomposition({root,source,metadata,npm:packStub,mode:'reconstruct',analysis,analysisBase});
  assert.equal(result.manifest.status,'draft');
  assert.equal(result.manifest.reconstruction.anchorVisibility,'hidden');
  const projectFile=path.join(root,'vidbricks-project.json');
  const manifest=JSON.parse(fs.readFileSync(projectFile,'utf8'));
  const scene=manifest.compositions[0];
  assert.equal(scene.objects.find(row=>row.id==='source-video').hidden,true);
  assert.equal(scene.objects.find(row=>row.id==='platform-title').component,'Title');
  assert.equal('assetBase' in result.manifest.elements.find(row=>row.id==='platform-title'),false);
  assert.equal('assetBase' in result.manifest.recognition.elements[0],false);
  assert.equal(scene.objects.find(row=>row.id==='platform-logo').component,'Artwork');
  assert.equal(checkDesktopProject(root,{edits:true}).count,3);

  const registry=schema(manifest);
  const opened=openProject(root,registry);
  opened.values.content={...(opened.values.content??{}),['platform-title']:{text:'重开后的标题'}};
  saveProject(root,registry,{revision:opened.revision,values:opened.values});
  const reopened=openProject(root,registry);
  assert.equal(reopened.values.content['platform-title'].text,'重开后的标题');
  assert.equal(checkDesktopProject(root,{edits:true}).count,3);

  const persisted=JSON.parse(fs.readFileSync(projectFile,'utf8'));
  const paths=[];
  for(const row of persisted.compositions[0].objects??[]) {
    for(const option of row.content?.asset?.options??[])paths.push(option.path);
  }
  assert.deepEqual(paths,['Media/preset-veryfast.mp4','Media/logo.svg']);
  assert.ok(paths.every(value=>value.includes('/')&&!value.includes('\\')));
  assert.ok(paths.every(value=>!path.isAbsolute(value)));
  assert.equal(result.manifest.source.path,'Media/preset-veryfast.mp4');
});

test('Windows 风格工程根路径不会污染可移植素材引用',()=>{
  const windowsRoot=path.win32.join('C:','Users','测试用户','VidBricks 工程');
  const portable=path.posix.join('Media','logo.svg');
  assert.equal(windowsRoot,'C:\\Users\\测试用户\\VidBricks 工程');
  assert.equal(portable,'Media/logo.svg');
  assert.equal(path.isAbsolute(portable),false);
  assert.equal(portable.includes('\\'),false);
});

test('本地分析把真实视频的帧差分结果保存为跟踪清单，不伪造独立素材',async t=>{
  if(!fs.existsSync(source))return t.skip('缺少真实视频 fixture');
  const parent=fs.mkdtempSync(path.join(os.tmpdir(),'VidBricks P3 本地识别 '));
  t.after(()=>fs.rmSync(parent,{recursive:true,force:true}));
  const root=path.join(parent,'工程副本');
  const result=await prepareDecomposition({root,source,metadata:probeDecompositionSource(source),npm:packStub,mode:'reconstruct',localAnalysis:true});
  assert.equal(result.manifest.recognition.provider,'local-frame-difference');
  assert.ok(result.manifest.recognition.elements.length>0);
  assert.ok(result.manifest.recognition.elements.every(row=>row.tracking?.observations?.length>1));
  assert.equal(result.manifest.elements.some(row=>row.representation==='reconstructed'),false);
  assert.equal(result.manifest.status,'partial');
  const project=JSON.parse(fs.readFileSync(path.join(root,'vidbricks-project.json'),'utf8'));
  assert.deepEqual(project.compositions[0].trackIds,[]);
  assert.equal(checkDesktopProject(root,{edits:true}).count,1);
  assert.ok(result.manifest.issues.some(row=>row.code==='RECONSTRUCTION_MISSING_ASSET'));
});
