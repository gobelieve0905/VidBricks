import {test} from 'node:test';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {readFileSync,mkdtempSync,cpSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {layerGraph,editLayers} from '../../src/layers.mjs';
import {contentValue} from '../../src/content.mjs';
import {createPart,detachParts,partKey,sharedFields,applyShared,importPart} from '../src/editor/custom-parts.mjs';
import {copyInstances} from '../src/editor/library-model.mjs';
import {peaks,sequences} from '../src/editor/media-inspect.mjs';
import {assistant} from '../assistant.mjs';
import {capturePart} from '../resource-store.mjs';

const directory=fileURLToPath(new URL('../../starter/',import.meta.url));
const load=name=>JSON.parse(readFileSync(directory+'vidbricks-'+name+'.json'));
const manifest=load('project'),base=load('refine'),scene=manifest.compositions[0];

test('named component copies share editable child slots, and detached subtrees keep independent values',()=>{
  const a=createPart(scene,base,['scene:title','scene:artwork'],'图文');
  const b=copyInstances(scene,a.values,[a.id]);
  const graph=layerGraph(scene,b.values);
  const instances=[a.id,b.ids[0]].map(id=>graph.nodes.get(id));
  assert.equal(partKey(instances[0]),partKey(instances[1]));
  const bound={graph,describe:id=>({controls:graph.nodes.get(id).component==='Title'?[{key:'text',slot:'content',type:'text'}]:[]})};
  const field=sharedFields(bound,instances).find(f=>f.key==='text');
  const synced=applyShared(scene,b.values,field,'共享');
  for(const n of field.targets)assert.equal(contentValue(synced,n,'text'),'共享');
  const separated=detachParts(scene,synced,[b.ids[0]]);
  const nodes=layerGraph(scene,separated).nodes;
  assert.notEqual(partKey(nodes.get(a.id)),partKey(nodes.get(b.ids[0])));
  assert.notEqual(...field.targets.map(n=>nodes.get(n.id).family));
  const one=applyShared(scene,separated,{...field,targets:[field.targets[0]]},'新标题');
  assert.equal(contentValue(one,field.targets[1],'text'),'共享');
  assert.throws(()=>detachParts(scene,editLayers(scene,synced,{[a.id]:{locked:true}}),[a.id]));
});

test('portable components remap media files and identifiers and keep a new independent family',()=>{
  const a=createPart(scene,base,['scene:title','scene:artwork'],'图文');
  const part=capturePart(scene,{manifest,values:a.values},a.id);
  assert.deepEqual(part.assets,['artwork/sunrise.svg']);
  const file={kind:'image',name:'新文件',path:'Media/new.svg'};
  const {doc,root}=importPart({manifest,values:base},scene,5,{part,files:[file],name:'组件'});
  const graph=layerGraph(doc.manifest.compositions[0],doc.values);
  assert.equal(graph.nodes.get(root).cutIn,5);
  const members=graph.all.filter(n=>n.parentId===root);
  assert.equal(members.length,2);
  assert.equal(members.find(n=>n.component==='Artwork').content.asset.default,file.path);
  assert.throws(()=>capturePart(scene,{manifest:{...manifest,components:[{name:'Title'}]},values:a.values},a.id));
});

test('sequence grouping respects gaps and folders, waveform keeps peaks across channels',()=>{
  const file=path=>({kind:'image',key:path,path,folder:''});
  const files=['f03.png','f01.png','f02.png','f05.png','f06.png','b/f07.png'].map(file);
  const runs=sequences(files);
  assert.equal(runs.size,3);
  assert.deepEqual(runs.get('f02.png').map(f=>f.key),['f01.png','f02.png','f03.png']);
  assert.deepEqual(peaks({numberOfChannels:2,getChannelData:c=>c?[0,-.5,0,0]:[0,.25,1,0]},2),[.5,1]);
});

test('organize rejects invalid folders once, pins file identities and scopes reuse to the selected installation',async t=>{
  const root=mkdtempSync(join(tmpdir(),'vb-organize-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  cpSync(join(directory,'public'),join(root,'public'),{recursive:true});
  const path='artwork/sunrise.svg';
  const body={action:'organize',agent:'demo',agentIdentity:'one',items:[{path,image:'/9j/AA=='}]};
  let calls=0;
  const ctx={directory:root,state:{job:{manifest}},signal:AbortSignal.timeout(3000),invoke:async({images,prompt})=>{
    calls++;assert.equal(images[0].mimeType,'image/jpeg');assert.match(prompt,/"image":1/);
    return JSON.stringify({items:[{index:0,path:'another.svg',name:'插画',folder:calls===1?'../bad':'背景',usage:'开场',tags:['晨光']}]});
  }};
  await assert.rejects(assistant(ctx,body),/资源描述无效/);
  assert.equal(calls,1,'无效分类不能自动重发');
  const answer=await assistant(ctx,body);
  assert.equal(answer.items[0].path,path);assert.equal(answer.items[0].meta.folder,'背景');assert.equal(calls,2);
  assert.deepEqual(await assistant(ctx,body),answer);assert.equal(calls,2);
  const switched={...body,agentIdentity:'two'};
  await assistant(ctx,switched);
  await assistant(ctx,switched);
  assert.equal(calls,3);
  await assistant(ctx,{...switched,agent:'other'});
  assert.equal(calls,4);
  for(const request of [{...body,agent:'external'},{...body,agentIdentity:undefined}]){
    await assistant(ctx,request);
    await assistant(ctx,request);
  }
  assert.equal(calls,8,'交接给原会话或缺少安装身份时不复用其他会话的分析');
  await assert.rejects(assistant(ctx,{...body,items:[{path:'../outside.png'}]}));
});
