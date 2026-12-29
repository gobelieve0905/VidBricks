import {starterFixture} from '../../test/starter-fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {hash} from '../../src/files.mjs';
import {backUp,creationFile} from '../trial.mjs';
import {listVersions,readVersion,publishVersion,editVersion,versionFile} from '../version-store.mjs';

function setup(t){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'vb-versions-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  return root;
}

test('T3.1 旧快照仅文档，历史来源、固定、标签与会话记录各自独立',t=>{
  const root=setup(t),doc={manifest:{compositions:[]},values:{}};
  const old=backUp(root,doc,'旧版');
  fs.writeFileSync(creationFile(root,'A'),'{"session":"secret"}');
  assert.deepEqual(readVersion(root,old.id),{status:'document',doc});
  const data={runtimeVersion:1,name:'初稿',source:'save',revision:hash('start'),
    files:['vidbricks-project.json','vidbricks-refine.json'].map(path=>({path,size:2,digest:hash('{}')}))};
  assert.throws(()=>publishVersion(root,data),/缺失/);
  fs.writeFileSync(versionFile(root,hash('{}')),'{}');
  const first=publishVersion(root,data);
  const second=publishVersion(root,{...data,source:'named',missing:['audio.wav']});
  assert.equal(readVersion(root,second.id).parent,first.id);
  const list=listVersions(root);
  assert.deepEqual(list.map(n=>n.status).sort(),['complete','document','incomplete']);
  assert.ok(!JSON.stringify(list).includes('secret'));
  const edited=editVersion(root,first.id,{name:'第一版',pinned:true});
  assert.equal(edited.digest,first.digest);
  assert.equal(edited.pinned,true);
  assert.throws(()=>editVersion(root,first.id,{digest:hash('bad')}));
  assert.throws(()=>readVersion(root,'../../secret'));
  const dir=path.join(root,'.vidbricks/versions');
  fs.writeFileSync(path.join(dir,'records',first.id+'.json'),'{}');
  assert.throws(()=>readVersion(root,first.id),/损坏/);
  fs.writeFileSync(path.join(dir,'index.json'),'{"version":2}');
  assert.throws(()=>listVersions(root),/版本不受支持/);
});

import {captureVersion,withVersion} from '../version-files.mjs';
import {fixture,example} from './creation-case.mjs';
import {compileScene} from '../agent-scene.mjs';
import {replaceScene} from '../src/story.mjs';
import {prepare,still} from '../host.mjs';
import {saveJson,readJson} from '../../src/files.mjs';
import {attachDrawings,rememberArt} from '../generated-art.mjs';

function base(t){
  const root=setup(t);
  const body=fixture(root,false);
  const scene=compileScene(example(false),{...body,files:body.media,brief:''}).scene;
  const doc=replaceScene(body.doc,body.id,scene);
  saveJson(path.join(root,'vidbricks-project.json'),doc.manifest);
  saveJson(path.join(root,'vidbricks-refine.json'),doc.values);
  return {root,doc,scene,asset:name=>path.join(root,'public',name)};
}

test('T3.2 素材改名和同名替换后仍能隔离重开、抽取相同画面及声音原件',async t=>{
  const {root,doc,asset}=base(t);
  const image=await still(await prepare({directory:root}),29);
  const audio=fs.readFileSync(asset('hit.wav'));
  fs.writeFileSync(asset('extra.svg'),'<svg/>');
  fs.writeFileSync(asset('private.svg'),'<svg/>');
  doc.manifest.compositions[0].objects.find(n=>n.id==='gel-1').content.asset.options.push({path:'extra.svg',name:'备用'});
  const point=await captureVersion(root,doc,{manual:{locked:['gel-23']}});
  fs.renameSync(asset('gel-1.svg'),asset('renamed.svg'));
  fs.writeFileSync(asset('gel-0.svg'),'<svg/>');
  fs.unlinkSync(asset('hit.wav'));
  let tmp;
  await withVersion(root,point.id,async(folder,snapshot,manual)=>{
    tmp=folder;
    assert.deepEqual(manual,{locked:['gel-23']});
    assert.deepEqual(snapshot,JSON.parse(JSON.stringify(doc)));
    assert.equal(fs.existsSync(path.join(folder,'public/private.svg')),false);
    assert.equal(fs.existsSync(path.join(folder,'public/extra.svg')),true);
    assert.ok(fs.readFileSync(path.join(folder,'public/hit.wav')).equals(audio));
    assert.ok((await still(await prepare({directory:folder}),29)).equals(image));
  });
  assert.equal(fs.existsSync(tmp),false);
  assert.equal(fs.readFileSync(asset('gel-0.svg'),'utf8'),'<svg/>');
});

test('T3.2 暂存模块、手写绘制和导入链，仅归档实际依赖',async t=>{
  const root=starterFixture(t);
  const doc={manifest:readJson(path.join(root,'vidbricks-project.json')),values:readJson(path.join(root,'vidbricks-refine.json'))};
  const {next,sources}=attachDrawings(root,doc,{components:[{name:'Halo'}]},{
    'drawings/art.tsx':"import {tint} from './tint';export default {Halo:()=> <div style={{color:tint}}/>};",
    'drawings/tint.ts':"export const tint='red';"});
  rememberArt(root,next.manifest,sources);
  const point=await captureVersion(root,next);
  const files=readVersion(root,point.id).files.map(f=>f.path);
  for(const key of ['src/art.tsx','src/components/Ribbon.tsx',...sources.keys()])assert.ok(files.includes(key),key);
  await withVersion(root,point.id,folder=>prepare({directory:folder}));
  const first=await restoreDraft(root,point.id);
  const again=await captureVersion(root,first.next);
  const second=await restoreDraft(root,again.id);
  const last=await captureVersion(root,second.next);
  const relative=id=>readVersion(root,id).files.filter(f=>f.path.startsWith('src/')).map(f=>[f.path.split('/').slice(2).join('/'),f.digest]).sort(([a],[b])=>a.localeCompare(b));
  assert.deepEqual(relative(last.id),relative(again.id));
  await withVersion(root,last.id,folder=>prepare({directory:folder}));
});

test('T3.2 禁止链接、凭据、非法路径与递归归档',async t=>{
  const {root,doc,asset}=base(t);
  const point=()=>captureVersion(root,doc);
  for(const file of ['../escape.svg','.vidbricks/versions/index.json','credentials.json','node_modules/a.svg']){
    doc.manifest.resources={version:1,assets:{[file]:{}}};
    await assert.rejects(point());
  }
  delete doc.manifest.resources;
  fs.writeFileSync(asset('gel-0.svg'),'<svg><!-- password="do-not-copy" --></svg>');
  await assert.rejects(point(),/凭据/);
  fs.unlinkSync(asset('gel-0.svg'));
  fs.symlinkSync(asset('gel-1.svg'),asset('gel-0.svg'));
  await assert.rejects(point(),/符号链接/);
  assert.deepEqual(listVersions(root),[]);
});

test('T3.2 规则输入和字体依赖随文档归档，历史不携带会话',async t=>{
  const {levels}=await import('./rule-case.mjs');
  const root=setup(t),body=fixture(root,false);
  const scene=compileScene(levels(),{...body,files:body.media,brief:''}).scene;
  const doc=replaceScene(body.doc,body.id,scene);
  fs.writeFileSync(path.join(root,'public','test.woff2'),'offline-font-enumeration');
  doc.manifest.compositions[0].objects[0].font='test.woff2';
  const point=await captureVersion(root,{...doc,conversation:'private chat'});
  await withVersion(root,point.id,(folder,copy)=>{
    assert.equal(fs.readFileSync(path.join(folder,'public/test.woff2'),'utf8'),'offline-font-enumeration');
    assert.ok(JSON.stringify(copy).includes('sameTeam'));
    assert.ok(!JSON.stringify(copy).includes('private chat'));
  });
});

test('T3.3 命名与采用前保护点本地执行，三版大素材只占一份',async t=>{
  const {root,doc,scene,asset}=base(t);
  const {assistant}=await import('../assistant.mjs');
  const state=await prepare({directory:root});
  const big=Buffer.alloc(4*1024*1024,1);
  fs.writeFileSync(asset('large.wav'),big);
  doc.manifest.resources={version:1,assets:{'large.wav':{}}};
  const ctx={directory:root,state,signal:AbortSignal.timeout(10000),invoke:()=>assert.fail('不应请求模型')};
  const action={action:'checkpoint',doc,id:scene.id};
  const {point}=await assistant(ctx,{...action,name:'第一版',pinned:true});
  assert.equal(point.pinned,true);
  const dir=path.join(root,'.vidbricks/versions/objects');
  const bytes=()=>fs.readdirSync(dir).reduce((n,key)=>n+fs.statSync(path.join(dir,key)).size,0);
  const first=bytes();
  for(const text of ['二','三']){
    doc.manifest.compositions[0].objects.find(n=>n.id==='magnet').content.text=text;
    await captureVersion(root,doc,{source:'save'});
  }
  const growth=bytes()-first;
  t.diagnostic('对象首版 '+first+' B，新增两版 '+growth+' B');
  assert.ok(growth>0&&growth<big.length);
  assert.equal(fs.readdirSync(dir).filter(k=>fs.statSync(path.join(dir,k)).size===big.length).length,1);
  const saved=await assistant(ctx,{...action,protect:true});
  assert.equal(saved.point.source,'protect');
  assert.equal(listVersions(root).length,4);
  assert.notEqual(fs.statSync(asset('large.wav')).ino,fs.statSync(versionFile(root,hash(big))).ino);
});

import {compareVersions} from '../version-compare.mjs';

test('T3.4 依照同一秒数对照版本，短片、旧快照与不同合成不伪造画面',async t=>{
  const root=setup(t),body=fixture(root,false);
  const make=(fps,seconds,text)=>{
    const scene=compileScene({objects:[{text}]},{...body,brief:'',files:[],settings:{...body.settings,fps,seconds}}).scene;
    return replaceScene(body.doc,body.id,scene);
  };
  const doc=make(30,3,'晨光');
  const left=(await captureVersion(root,doc)).id;
  const right=(await captureVersion(root,make(24,2,'日落'))).id;
  const check=options=>compareVersions(root,{left,right,id:body.id,frame:30,fps:30,...options});
  await assert.rejects(compareVersions(root,{left,right,id:body.id,frame:30,fps:30},AbortSignal.abort()),{name:'AbortError'});
  const pair=await check();
  assert.deepEqual(pair.items.map(n=>n.image.frame),[30,24]);
  assert.deepEqual(pair.objects,['vb-title']);
  assert.ok(!pair.identical);
  assert.ok(pair.edits.some(n=>n.type==='text'&&n.from==='晨光'&&n.to==='日落'));
  assert.deepEqual((await check({right:left})).edits,[]);
  assert.ok((await check({right:left})).identical);
  assert.match((await check({frame:70})).items[1].missing[0],/时长/);
  assert.match((await check({id:'None'})).items[0].missing[0],/合成/);
  const legacy=backUp(root,doc,'曾用');
  assert.match((await check({right:legacy.id})).items[1].missing[0],/仅文档/);
});

import {restoreDraft,persistAssets} from '../version-restore.mjs';
import {saveRefinement,readRefinement} from '../../src/refine-store.mjs';
import {remember,assistant} from '../assistant.mjs';
import {randomUUID} from 'node:crypto';
import {retainArt} from '../generated-art.mjs';

test('T3.5 删除会话保留后继版本，另一窗口保存后拒绝覆盖，回滚暂存素材',async t=>{
  const {root,doc,scene,asset}=base(t);
  t.after(retainArt(root));
  const session=randomUUID(),id=scene.id;
  remember(root,{composition:id,session,prompt:'private'});
  const first=await captureVersion(root,doc,{manual:{locked:['gel-23']}});
  const before=readRefinement(root);
  fs.writeFileSync(asset('gel-0.svg'),'<svg/>');
  const second=await captureVersion(root,doc,{source:'save'});
  await assistant({directory:root,invoke:()=>assert.fail()},{action:'deleteSession',id,session});
  const {next,manual}=await restoreDraft(root,first.id);
  assert.deepEqual(manual,{locked:['gel-23']});
  assert.equal(readVersion(root,second.id).parent,first.id);
  const file=path.join(root,'vidbricks-refine.json');
  fs.appendFileSync(file,' ');
  const current=fs.readFileSync(file,'utf8');
  assert.throws(()=>persistAssets(root,next.manifest,next.values,()=>saveRefinement(root,before)),/其他窗口/);
  assert.equal(fs.readFileSync(file,'utf8'),current);
  assert.deepEqual(fs.readdirSync(asset('vb-history')),[]);
  assert.equal(fs.readFileSync(asset('gel-0.svg'),'utf8'),'<svg/>');
  await withVersion(root,second.id,folder=>assert.equal(fs.readFileSync(path.join(folder,'public/gel-0.svg'),'utf8'),'<svg/>'));
});

test('T3.6 篡改摘要、缺件、未知格式、中断写入及损坏索引均不冒充完整恢复',async t=>{
  const {root,doc}=base(t);
  const point=await captureVersion(root,doc);
  const dir=path.join(root,'.vidbricks/versions');
  const file=readVersion(root,point.id).files.find(f=>f.path.endsWith('.wav'));
  const target=versionFile(root,file.digest);
  const original=fs.readFileSync(target);
  fs.writeFileSync(target,Buffer.alloc(original.length));
  await assert.rejects(restoreDraft(root,point.id),/损坏.*wav/);
  fs.unlinkSync(target);
  await assert.rejects(restoreDraft(root,point.id),/缺失.*wav/);
  fs.writeFileSync(target,original);
  const index=path.join(dir,'index.json');
  const rename=fs.renameSync;
  const stub=t.mock.method(fs,'renameSync',(from,to)=>{
    if(to===index)throw Error('ENOSPC');
    return rename(from,to);
  });
  await assert.rejects(captureVersion(root,doc,{source:'protect'}),/ENOSPC/);
  stub.mock.restore();
  assert.deepEqual(listVersions(root).map(n=>n.digest),[point.digest]);
  const lock=path.join(dir,'write.lock');
  fs.writeFileSync(lock,String(process.pid));
  await assert.rejects(captureVersion(root,doc),/正在写入/);
  fs.writeFileSync(lock,'2147483646');
  await captureVersion(root,doc);
  assert.equal(listVersions(root).length,2);
  const good=readJson(index);
  saveJson(index,{...good,version:2});
  assert.throws(()=>listVersions(root),/版本不受支持/);
  saveJson(index,{...good,entries:[]});
  assert.throws(()=>listVersions(root),/损坏/);
  fs.writeFileSync(index,'{');
  await assert.rejects(captureVersion(root,doc),/索引损坏/);
  assert.equal(fs.readFileSync(index,'utf8'),'{');
  assert.ok(await prepare({directory:root}));
});

import {usage,cleanup,resumeCleanup,lease} from '../version-usage.mjs';
test('T3.7 固定、草稿、当前保存、读写任务、过期确认与中断恢复',async t=>{
  const {root,doc,asset}=base(t);
  const image=fs.readFileSync(asset('gel-0.svg'));
  const first=await captureVersion(root,doc,{pinned:true});
  doc.manifest.compositions[0].objects[0].name='新版本';
  const second=await captureVersion(root,doc,{source:'save'});
  assert.throws(()=>usage(root,first.id),/固定/);
  assert.throws(()=>usage(root,second.id),/正式/);
  editVersion(root,first.id,{pinned:false});
  const before=usage(root,first.id);
  assert.ok(before.shared>image.length&&before.reclaim>0&&before.total>before.reclaim);
  await withVersion(root,first.id,()=>assert.throws(()=>cleanup(root,first.id,before.token),/使用/));
  const end=lease(root,'write');
  try{assert.throws(()=>usage(root,first.id),/使用/);}finally{end();}
  const close=retainArt(root);
  try{
    await restoreDraft(root,first.id);
    assert.throws(()=>usage(root,first.id),/使用/);
  }finally{close();}
  editVersion(root,second.id,{name:'后继'});
  assert.throws(()=>cleanup(root,first.id,before.token),/已变化/);
  const dir=path.join(root,'.vidbricks/versions');
  const file=path.join(dir,'records',first.id+'.json');
  const unlink=fs.unlinkSync;
  const fault=t.mock.method(fs,'unlinkSync',target=>{
    if(target===file)throw Error('interrupted');
    unlink(target);
  });
  assert.throws(()=>cleanup(root,first.id,usage(root,first.id).token),/interrupted/);
  fault.mock.restore();
  assert.equal(listVersions(root).length,1);
  assert.ok(fs.existsSync(file));
  resumeCleanup(root);
  assert.ok(!fs.existsSync(file));
  assert.equal(readVersion(root,second.id).parent,first.id);
  await withVersion(root,second.id,()=>{});
  assert.ok(fs.readFileSync(asset('gel-0.svg')).equals(image));
  assert.equal(readJson(path.join(dir,'index.json')).deleted[0].digest,first.digest);
});

import {requireMaster} from '../src/editor/version-panel.mjs';
test('T9.2 变体只允许浏览历史，恢复需要切回母版',()=>{
  assert.doesNotThrow(()=>requireMaster({}));
  for(const axis of ['variant','locale','size'])assert.throws(()=>requireMaster({[axis]:'one'}),/母版/);
});

import {notes} from '../notes.mjs';
import {noteDigest} from '../src/notes.mjs';
test('T10.4 二十轮手调、批注、局改、撤销重做、同名替换和重开',async t=>{
  const {root,doc,asset,scene}=base(t);
  const original=fs.readFileSync(asset('gel-0.svg'));
  const files=new Map(),history=[];
  const times=[],growth=[];
  let raw=0,unique=0;
  for(let i=1;i<=20;i++){
    const start=performance.now(),before=structuredClone(doc.values);
    doc.values.positions['gel-23']=[i,-i];
    notes(root,{action:'create',sequence:i-1,note:{composition:scene.id,edition:'||',baseline:await noteDigest(doc),
      width:640,height:360,fps:30,from:0,to:1,message:'位置 '+i,targets:['gel-23'],limit:true,status:'open'}});
    doc.values.scales['gel-24']=100+i;
    const redo=structuredClone(doc.values);
    doc.values=before;
    assert.equal(doc.values.scales['gel-24']??100,99+i);
    doc.values=redo;
    if(i===9)fs.copyFileSync(asset('gel-2.svg'),asset('gel-0.svg'));
    if(i===16)fs.writeFileSync(asset('gel-0.svg'),original);
    saveJson(path.join(root,'vidbricks-refine.json'),doc.values);
    const point=await captureVersion(root,doc,{source:'save',pinned:i===1});
    history.push(point);
    const prior=unique;
    for(const f of readVersion(root,point.id).files){
      raw+=f.size;
      if(!files.has(f.digest)){unique+=f.size;files.set(f.digest,f.size);}
    }
    growth.push(unique-prior);
    const close=retainArt(root);
    try{
      const restored=await restoreDraft(root,point.id);
      assert.deepEqual(restored.next.values.positions['gel-23'],[i,-i]);
      assert.equal(restored.next.values.scales['gel-24'],100+i);
      if(i===10)assert.match(JSON.stringify((await restoreDraft(root,history[0].id)).next),/vb-history/);
    }finally{close();}
    times.push(Math.round(performance.now()-start));
  }
  assert.equal(listVersions(root).length,20);
  assert.equal(notes(root,{action:'list'}).items.length,20);
  assert.throws(()=>usage(root,history[0].id),/固定/);
  const {total,reclaim}=usage(root,history[2].id);
  assert.ok(raw>unique&&reclaim>0&&reclaim<total);
  console.log({raw,unique,total,reclaim,times,growth});
});
