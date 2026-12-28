import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {createRenderTransport} from '../scripts/render/browser.mjs';
import {
  classifyDecompositionElement,
  checkDecompositionProject,
  createDecompositionManifest,
  decompositionDelivery,
  recognizeDecompositionObjects,
  rebuildDecomposition,
  reopenDecompositionProject,
  probeDecompositionSource,
  readDecompositionChecks,
  readDecompositionManifest,
  verifyDecompositionElements,
  writeDecompositionManifest,
} from '../src/decomposition.mjs';
import {checkEditability} from '../src/editability.mjs';

test('默认渲染传输使用 memory-pipe，页面请求在内存中完成', async()=>{
  const requests=new Map();
  const page={
    async evaluateOnNewDocument(){},
    async setRequestInterception(value){assert.equal(value,true);},
    on(event,handler){requests.set(event,handler);},
    off(event,handler){if(requests.get(event)===handler)requests.delete(event);},
  };
  const transport=await createRenderTransport({
    script:'window.seekFrame=()=>{}',
    job:{scene:{width:320,height:180}},
    transport:'memory-pipe',
    assets:new Map([['/asset.bin',['application/octet-stream',Buffer.from('asset')]]]),
    receive:async(req,res)=>{
      let data=Buffer.alloc(0);
      for await(const chunk of req)data=Buffer.concat([data,chunk]);
      res.writeHead(201,{'content-type':'application/octet-stream'});
      res.end(data);
    },
  });
  assert.equal(transport.kind,'memory-pipe');
  assert.equal(transport.url,'https://vidbricks.invalid/');
  await transport.attach(page);
  const handler=requests.get('request');
  assert.equal(typeof handler,'function');
  const responses=[];
  const get=async pathname=>handler({
    url:()=>new URL(pathname,transport.url).href,method:()=> 'GET',headers:()=>({}),postData:()=>undefined,
    respond:async result=>responses.push(result),abort:async()=>{throw Error('unexpected abort');},
  });
  await get('/input.json');
  assert.equal(responses.at(-1).status,200);
  assert.match(Buffer.from(responses.at(-1).body).toString(),/scene/);
  const posted=Buffer.from('memory payload').toString('base64');
  await handler({
    url:()=>new URL('0',transport.url).href,method:()=> 'POST',headers:()=>({'x-vb-memory-base64':'1'}),postData:()=>posted,
    respond:async result=>responses.push(result),abort:async()=>{throw Error('unexpected abort');},
  });
  assert.equal(responses.at(-1).status,201);
  assert.equal(Buffer.from(responses.at(-1).body).toString(),'memory payload');
  transport.stop();
  assert.equal(requests.size,0);
});

test('拆解清单区分可导入基底、待验证元素和保真状态',()=>{
  const source=classifyDecompositionElement({representation:'source-backed',editability:'not-editable'});
  assert.equal(source.editability,'not-editable');
  assert.throws(()=>classifyDecompositionElement({representation:'source-backed',editability:'verified'}),/source-backed/);
  const manifest=createDecompositionManifest({source:'public/Media/input.mp4',width:1920,height:1080,fps:30,duration:2,
    mode:'hybrid',status:'pending',elements:[{id:'source-video',component:'Video',...source}],
    issues:[{code:'DECOMPOSITION_PENDING'}]});
  assert.equal(manifest.status,'pending');
  assert.equal(manifest.fidelity.status,'unverified');
  assert.equal(manifest.editability.status,'unverified');
  assert.throws(()=>createDecompositionManifest({source:'x.mp4',width:1,height:1,fps:1,duration:1,layerLevel:'L4'}),/拆解层级/);
  assert.deepEqual(decompositionDelivery(manifest),{
    importable:true,editable:false,fidelity:false,sourceMode:'auto',sourceStrategy:'auto',
    counts:{elements:1,editable:0,pending:1},status:'pending'
  });
});

function makeDecompositionFixture() {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'vidbricks-decomposition-test-'));
  fs.mkdirSync(path.join(root,'public','Media'),{recursive:true});
  fs.writeFileSync(path.join(root,'public','Media','card.svg'),'<svg xmlns="http://www.w3.org/2000/svg" width="80" height="40"><rect width="80" height="40" fill="#35a"/></svg>');
  const project={positionVersion:2,timingVersion:1,contentVersion:1,runtimeVersion:1,entry:'src/index.tsx',componentVersions:{Video:1},compositions:[{
    id:'DecomposedVideo',layerVersion:1,animationVersion:1,layerEntry:'src/Stage.tsx',fps:30,width:320,height:180,
    objects:[{id:'source-video',name:'原视频来源（保真基底）',component:'Video',pivot:[160,90],scalable:true,size:[320,180],from:0,to:60,
      content:{asset:{kind:'video',default:'Media/input.mp4',options:[{name:'input.mp4',path:'Media/input.mp4'}]}}}],
    timing:{duration:60,events:[]}
  }]};
  fs.writeFileSync(path.join(root,'vidbricks-project.json'),JSON.stringify(project,null,2)+'\n');
  const manifest=createDecompositionManifest({source:'Media/input.mp4',sourceDigest:'digest-1',width:320,height:180,fps:30,duration:2,
    mode:'hybrid',layerLevel:'L3',status:'pending',elements:[{id:'source-video',name:'原视频来源（保真基底）',component:'Video',representation:'source-backed',
      editability:'not-editable',sourceFrameRange:[0,60],confidence:1}],issues:[{code:'DECOMPOSITION_PENDING'}]});
  writeDecompositionManifest(root,manifest);
  return root;
}

test('对象识别适配器保留稳定 ID、证据、帧范围和素材来源',()=>{
  const recognition=recognizeDecompositionObjects({sourceDigest:'digest-1',frameCount:60,width:320,height:180,analysis:{
    provider:'local-labeler',sourceDigest:'digest-1',observations:[
      {frame:0,elements:[{id:'card',kind:'image',asset:'Media/card.svg',bbox:[10,20,80,40],confidence:.92}]},
      {frame:30,elements:[{id:'card',kind:'image',bbox:[12,20,80,40],visible:true}]},
    ]
  }});
  assert.equal(recognition.elements.length,1);
  assert.equal(recognition.elements[0].id,'card');
  assert.deepEqual(recognition.elements[0].sourceFrameRange,[0,60]);
  assert.deepEqual(recognition.elements[0].bbox,{x:10,y:20,width:80,height:40});
  assert.equal(recognition.elements[0].evidence.length,2);
  assert.equal(recognition.elements[0].representation,'reconstructed');
  assert.throws(()=>recognizeDecompositionObjects({sourceDigest:'other',frameCount:60,width:320,height:180,analysis:{sourceDigest:'digest-1',elements:[{id:'x',bbox:[0,0,1,1]}]}}),/版本不一致/);
  assert.throws(()=>recognizeDecompositionObjects({sourceDigest:'digest-1',frameCount:60,width:320,height:180,analysis:{elements:[{id:'x',bbox:[0,0,1,1]},{id:'x',bbox:[0,0,1,1]}]}}),/重复/);
  assert.throws(()=>recognizeDecompositionObjects({sourceDigest:'digest-1',frameCount:60,width:320,height:180,analysis:{elements:[{id:'source-video',bbox:[0,0,1,1]}]}}),/保真基底/);
  const emptyLocal=recognizeDecompositionObjects({sourceDigest:'digest-1',frameCount:60,width:320,height:180,
    analysis:{provider:'local-frame-difference',sourceDigest:'digest-1',elements:[]}});
  assert.deepEqual(emptyLocal.elements,[]);
});

test('元素重建隐藏原片基底，并通过逐元素移动与独显验证',async()=>{
  const root=makeDecompositionFixture();
  try {
    const recognition=recognizeDecompositionObjects({sourceDigest:'digest-1',frameCount:60,width:320,height:180,analysis:{
      provider:'test-labeler',sourceDigest:'digest-1',elements:[
        {id:'card',name:'卡片',kind:'image',asset:'Media/card.svg',bbox:[10,20,80,40],sourceFrameRange:[0,60],confidence:.95},
        {id:'title',name:'标题',kind:'text',text:'可编辑标题',color:'#ffffff',bbox:[100,40,120,28],sourceFrameRange:[10,50],confidence:.88},
      ]
    }});
    const rebuilt=await rebuildDecomposition({root,recognition,mode:'reconstruct'});
    const project=JSON.parse(fs.readFileSync(path.join(root,'vidbricks-project.json'),'utf8'));
    const scene=project.compositions[0];
    assert.equal(scene.objects.find(row=>row.id==='source-video').hidden,true);
    assert.equal(scene.objects.find(row=>row.id==='source-video').role,'reference');
    assert.deepEqual(scene.objects.filter(row=>row.id!=='source-video').map(row=>row.id),['card','title']);
    assert.equal(scene.objects.find(row=>row.id==='card').component,'Artwork');
    assert.equal(scene.objects.find(row=>row.id==='title').component,'Title');
    assert.equal(rebuilt.manifest.reconstruction.anchorVisibility,'hidden');
    const render=async directory=>{
      const current=JSON.parse(fs.readFileSync(path.join(directory,'vidbricks-project.json'),'utf8')).compositions[0];
      return Buffer.from(JSON.stringify(current.objects.filter(row=>!row.hidden).map(row=>({id:row.id,pivot:row.pivot,content:row.content,props:row.props}))));
    };
    const checked=await verifyDecompositionElements({root,render});
    assert.equal(checked.manifest.status,'verified');
    assert.deepEqual(checked.manifest.editability.verifiedIds.sort(),['card','title']);
    const actions=JSON.parse(fs.readFileSync(path.join(root,'vidbricks-checks.json'),'utf8'));
    assert.ok(Array.isArray(actions));
    assert.deepEqual(actions.map(row=>[row.id,row.op,row.value]),[['card','move',[1,0]],['title','move',[1,0]]]);
    const savedProject=JSON.parse(fs.readFileSync(path.join(root,'vidbricks-project.json'),'utf8'));
    assert.doesNotThrow(()=>checkEditability(root,savedProject,{positions:{},scales:{},scalesX:{},scalesY:{},content:{}}));
    assert.equal(readDecompositionChecks(root).status,'verified');
    assert.deepEqual(readDecompositionManifest(root).elements.find(row=>row.id==='title').editability,'verified');
  } finally {fs.rmSync(root,{recursive:true,force:true});}
});

test('跟踪图层写入跨帧关键帧，并逐帧验证移动与独显',async()=>{
  const root=makeDecompositionFixture();
  try {
    const recognition=recognizeDecompositionObjects({sourceDigest:'digest-1',frameCount:60,width:320,height:180,analysis:{
      provider:'local-frame-difference',sourceDigest:'digest-1',frames:[0,20,40],elements:[{
        id:'tracked-card',name:'跟踪卡片',kind:'shape',component:'Shape',props:{tint:'#35a'},
        bbox:[10,20,40,24],sourceFrameRange:[0,60],representation:'reconstructed',confidence:.8,
        tracking:{provider:'local-frame-difference',method:'frame-difference-iou',status:'tracked',layer:{zIndex:0,role:'tracked-object'},observations:[
          {frame:0,bbox:[10,20,40,24]},
          {frame:20,bbox:[26,24,40,24]},
          {frame:40,bbox:[44,28,40,24]}
        ]}
      }]
    }});
    assert.equal(recognition.elements[0].tracking.observations.length,3);
    assert.equal(recognition.elements[0].tracking.layer.role,'tracked-object');
    const rebuilt=await rebuildDecomposition({root,recognition,mode:'reconstruct'});
    const object=JSON.parse(fs.readFileSync(path.join(root,'vidbricks-project.json'),'utf8')).compositions[0].objects.find(row=>row.id==='tracked-card');
    assert.equal(object.keys.length,3);
    assert.deepEqual(object.keys.map(row=>row.f),[0,20,40]);
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(root,'vidbricks-project.json'),'utf8')).compositions[0].trackIds,['tracked-card']);
    const render=async directory=>{
      const current=JSON.parse(fs.readFileSync(path.join(directory,'vidbricks-project.json'),'utf8')).compositions[0];
      return Buffer.from(JSON.stringify(current.objects.filter(row=>!row.hidden).map(row=>({id:row.id,pivot:row.pivot,keys:row.keys,props:row.props}))));
    };
    const checked=await verifyDecompositionElements({root,render});
    const receipt=checked.checks.elements[0];
    assert.deepEqual(receipt.frames.map(row=>row.frame),[0,20,40]);
    assert.deepEqual(receipt.verifiedFrames,[0,20,40]);
    assert.equal(receipt.failedFrames.length,0);
    assert.equal(receipt.status,'verified');
    assert.equal(rebuilt.manifest.elements.find(row=>row.id==='tracked-card').representation,'reconstructed');
  } finally {fs.rmSync(root,{recursive:true,force:true});}
});

test('只有边界框而没有可重建参数时保留结构性问题，不虚报可编辑',async()=>{
  const root=makeDecompositionFixture();
  try {
    const recognition=recognizeDecompositionObjects({sourceDigest:'digest-1',frameCount:60,width:320,height:180,analysis:{
      provider:'test-labeler',sourceDigest:'digest-1',elements:[{id:'baked-subject',kind:'unknown',bbox:[20,20,50,50],sourceFrameRange:[0,60]}]
    }});
    const rebuilt=await rebuildDecomposition({root,recognition});
    assert.equal(rebuilt.manifest.status,'partial');
    assert.equal(rebuilt.delivery.editable,false);
    assert.equal(rebuilt.manifest.elements.find(row=>row.id==='baked-subject').representation,'structural-only');
    assert.equal(rebuilt.manifest.issues.at(-1).code,'RECONSTRUCTION_MISSING_ASSET');
    const checked=await verifyDecompositionElements({root,render:async()=>Buffer.from('unchanged')});
    assert.equal(checked.manifest.status,'partial');
    assert.equal(checked.checks.elements.length,0);
    assert.equal(checked.delivery.editable,false);
    assert.equal(fs.existsSync(path.join(root,'vidbricks-checks.json')),false);
  } finally {fs.rmSync(root,{recursive:true,force:true});}
});

test('exact 模式保留可见原片，不把识别候选伪装成独立图层',async()=>{
  const root=makeDecompositionFixture();
  try {
    const recognition=recognizeDecompositionObjects({sourceDigest:'digest-1',frameCount:60,width:320,height:180,analysis:{
      sourceDigest:'digest-1',elements:[{id:'title',kind:'text',text:'原片标题',bbox:[10,10,100,24],sourceFrameRange:[0,60]}]
    }});
    const rebuilt=await rebuildDecomposition({root,recognition,mode:'exact'});
    const project=JSON.parse(fs.readFileSync(path.join(root,'vidbricks-project.json'),'utf8'));
    const source=project.compositions[0].objects.find(row=>row.id==='source-video');
    assert.equal(source.hidden,false);
    assert.equal(rebuilt.manifest.reconstruction.anchorVisibility,'visible');
    const title=rebuilt.manifest.elements.find(row=>row.id==='title');
    assert.equal(title.representation,'source-backed');
    assert.equal(title.editability,'not-editable');
    assert.deepEqual(project.compositions[0].objects.map(row=>row.id),['source-video']);
  } finally {fs.rmSync(root,{recursive:true,force:true});}
});

test('真实视频可端到端拆解、保存重开并通过 VidBricks 工程检查',()=>{
  const repo=path.resolve(import.meta.dirname,'..');
  const source=path.join(repo,'qa','render-speed','preset-veryfast.mp4');
  if(!fs.existsSync(source))return;
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),'vidbricks-real-decomposition-'));
  try {
    const root=path.join(temp,'project');
    const info=probeDecompositionSource(source);
    const frameCount=Math.max(1,Math.round(info.duration*info.fps));
    const sourceDigest=createHash('sha256').update(fs.readFileSync(source)).digest('hex');
    const analysisPath=path.join(temp,'analysis.json');
    fs.writeFileSync(analysisPath,JSON.stringify({provider:'local-fixture',sourceDigest,elements:[
      {id:'e2e-title',kind:'text',text:'真实视频端到端标题',bbox:[8,8,Math.min(240,info.width-8),36],sourceFrameRange:[0,Math.min(frameCount,30)]}
    ]},null,2)+'\n');
    execFileSync(process.execPath,['bin.mjs','decompose',source,root,'--analysis',analysisPath,'--rebuild','--mode','reconstruct'],{cwd:repo,encoding:'utf8'});
    const checked=checkDecompositionProject(root,{edits:true});
    assert.equal(checked.manifest.status,'draft');
    assert.equal(checked.delivery.importable,true);
    assert.equal(checked.project.compositions[0].objects.some(row=>row.id==='e2e-title'),true);
    assert.equal(checked.sourceDigest,sourceDigest);
    assert.equal('assetBase' in checked.manifest.elements.find(row=>row.id==='e2e-title'),false);
    const reopened=reopenDecompositionProject(root,{edits:true});
    assert.equal(reopened.stable,true);
    assert.equal(reopened.project.compositions[0].objects.map(row=>row.id).join(','),checked.project.compositions[0].objects.map(row=>row.id).join(','));
  } finally {fs.rmSync(temp,{recursive:true,force:true});}
});
