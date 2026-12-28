import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {reconstructCodeSource,snapshotCodeSource,codeSourceReconstructionProvider} from '../src/code-source-reconstruction.mjs';
import {createDecompositionManifest,recognizeDecompositionObjects,rebuildDecomposition,writeDecompositionManifest} from '../src/decomposition.mjs';

function tempDirectory(prefix='vidbricks-code-source-') { return fs.mkdtempSync(path.join(os.tmpdir(),prefix)); }

test('代码源静态解析支持 JSON、JS、TS 和 TSX 的对象声明',()=>{
  const cases=[
    ['json',JSON.stringify({objects:[{id:'json-title',kind:'text',text:'JSON',pivot:[40,20],size:[80,24]}]})],
    ['js',`const title={id:'js-title',kind:'text',text:'JS',pivot:[40,20],size:[80,24]}; export default {objects:[title]};`],
    ['ts',`const title: any={id:'ts-title',kind:'text',text:'TS',pivot:[40,20],size:[80,24]}; export const scene={objects:[title]};`],
    ['tsx',`const layers=[{id:'tsx-title',kind:'text',text:'TSX',pivot:[40,20],size:[80,24]}]; export default <Stage objects={layers}/>;`]
  ];
  for(const [extension,source] of cases) {
    const directory=tempDirectory();
    try {
      const file=path.join(directory,'scene.'+extension); fs.writeFileSync(file,source);
      const result=reconstructCodeSource({source:file,frameCount:60,width:320,height:180});
      assert.equal(result.provider,codeSourceReconstructionProvider);
      assert.equal(result.status,'reconstructed');
      assert.deepEqual(result.elements.map(row=>row.id),[extension+'-title']);
      assert.equal(result.elements[0].kind,'text');
      assert.equal(result.elements[0].editability,'unverified');
    } finally { fs.rmSync(directory,{recursive:true,force:true}); }
  }
  const jsxDirectory=tempDirectory();
  try {
    const file=path.join(jsxDirectory,'Stage.tsx');
    fs.writeFileSync(file,'export default function Stage(){return <Title id="jsx-title" text="JSX" x={40} y={20} width={80} height={24}/>;}');
    const result=reconstructCodeSource({source:file,frameCount:60,width:320,height:180});
    assert.deepEqual(result.elements.map(row=>row.id),['jsx-title']);
    assert.equal(result.elements[0].kind,'text');
  } finally { fs.rmSync(jsxDirectory,{recursive:true,force:true}); }
  const directory=tempDirectory();
  try {
    const file=path.join(directory,'vidbricks-project.json');
    fs.writeFileSync(file,JSON.stringify({compositions:[{id:'Scene',objects:[{id:'project-title',component:'Title',content:{text:'工程源码'},pivot:[40,20],size:[80,24]}]}]}));
    assert.deepEqual(reconstructCodeSource({source:file,frameCount:60,width:320,height:180}).elements.map(row=>row.id),['project-title']);
  } finally { fs.rmSync(directory,{recursive:true,force:true}); }
});

test('代码源保留形状、图片和简单 keys 关键帧，并保存源码快照',()=>{
  const directory=tempDirectory();
  try {
    fs.mkdirSync(path.join(directory,'Media'));
    fs.writeFileSync(path.join(directory,'Media','card.svg'),'<svg xmlns="http://www.w3.org/2000/svg" width="20" height="10"><rect width="20" height="10"/></svg>');
    fs.writeFileSync(path.join(directory,'scene.js'),`const title={id:'title',kind:'text',text:'可编辑',pivot:[40,20],size:[80,24],keys:[{f:0},{f:30,x:20}]};
      const card={id:'card',kind:'image',path:'Media/card.svg',pivot:[100,80],size:[20,10]};
      const box={id:'box',kind:'rectangle',pivot:[180,80],size:[40,20],props:{tint:'#35a'}};
      export default {objects:[title,card,box]};`);
    const result=reconstructCodeSource({source:directory,frameCount:60,width:320,height:180});
    assert.equal(result.elements.length,3);
    assert.equal(result.elements.find(row=>row.id==='title').tracking.observations.length,2);
    assert.equal(result.elements.find(row=>row.id==='card').asset,'Media/card.svg');
    assert.equal(result.elements.find(row=>row.id==='box').kind,'shape');
    const root=tempDirectory('vidbricks-code-snapshot-');
    try {
      const snapshot=snapshotCodeSource(root,directory);
      assert.equal(snapshot.directory,'source-code');
      assert.equal(snapshot.files.length,1);
      assert.equal(fs.readFileSync(path.join(root,'source-code','scene.js'),'utf8').includes("id:'title'"),true);
      assert.match(snapshot.digest,/^[a-f0-9]{64}$/);
    } finally { fs.rmSync(root,{recursive:true,force:true}); }
  } finally { fs.rmSync(directory,{recursive:true,force:true}); }
});

test('源码识别结果可重建 VidBricks 图层，验证前不虚报可编辑',async()=>{
  const root=tempDirectory('vidbricks-code-rebuild-');
  const sourceRoot=tempDirectory('vidbricks-code-input-');
  try {
    fs.mkdirSync(path.join(root,'public','Media'),{recursive:true});
    fs.writeFileSync(path.join(root,'public','Media','input.mp4'),'video');
    fs.mkdirSync(path.join(sourceRoot,'Media'));
    fs.writeFileSync(path.join(sourceRoot,'Media','card.svg'),'<svg xmlns="http://www.w3.org/2000/svg" width="20" height="10"><rect width="20" height="10"/></svg>');
    fs.writeFileSync(path.join(sourceRoot,'scene.json'),JSON.stringify({objects:[
      {id:'title',kind:'text',text:'源码标题',pivot:[80,30],size:[120,28]},
      {id:'card',kind:'image',path:'Media/card.svg',pivot:[100,90],size:[20,10]}
    ]}));
    const project={runtimeVersion:1,entry:'src/index.tsx',componentVersions:{Video:1},compositions:[{
      id:'DecomposedVideo',layerVersion:1,animationVersion:1,layerEntry:'src/Stage.tsx',fps:30,width:320,height:180,
      timing:{duration:60,events:[]},objects:[{id:'source-video',component:'Video',pivot:[160,90],size:[320,180],from:0,to:60,
        content:{asset:{kind:'video',default:'Media/input.mp4',options:[{name:'input.mp4',path:'Media/input.mp4'}]}}}]
    }]};
    fs.writeFileSync(path.join(root,'vidbricks-project.json'),JSON.stringify(project));
    writeDecompositionManifest(root,createDecompositionManifest({source:'Media/input.mp4',sourceDigest:'video-digest',width:320,height:180,fps:30,duration:2,mode:'reconstruct',layerLevel:'L3',status:'pending',elements:[{id:'source-video',component:'Video',representation:'source-backed',editability:'not-editable',sourceFrameRange:[0,60]}]}));
    const code=reconstructCodeSource({source:sourceRoot,frameCount:60,width:320,height:180});
    const recognition=recognizeDecompositionObjects({sourceDigest:'video-digest',frameCount:60,width:320,height:180,assetBase:sourceRoot,
      analysis:{provider:code.provider,sourceDigest:'video-digest',elements:code.elements}});
    const rebuilt=await rebuildDecomposition({root,recognition,mode:'reconstruct',keepSourceVideo:true});
    const scene=JSON.parse(fs.readFileSync(path.join(root,'vidbricks-project.json'),'utf8')).compositions[0];
    assert.equal(scene.objects.find(row=>row.id==='source-video').hidden,false);
    assert.deepEqual(scene.objects.filter(row=>row.id!=='source-video').map(row=>row.id),['title','card']);
    assert.equal(rebuilt.manifest.elements.find(row=>row.id==='title').editability,'unverified');
    assert.equal(rebuilt.manifest.elements.find(row=>row.id==='card').representation,'reconstructed');
  } finally { fs.rmSync(root,{recursive:true,force:true}); fs.rmSync(sourceRoot,{recursive:true,force:true}); }
});

