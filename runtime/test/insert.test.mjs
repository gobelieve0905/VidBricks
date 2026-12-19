import {PNG} from 'pngjs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {Readable} from 'node:stream';
import {assetUrl} from '../src/scene.mjs';
import {importMedia,listMedia,readMedia} from '../media-library.mjs';
import {addLayer} from '../src/insert.mjs';
import {openProject,saveProject} from '../src/project.mjs';
import {schema} from '../src/schema.mjs';
import {readProjectManifest} from '../../src/content-project.mjs';
import {editProject} from '../src/edit.mjs';
import {layerGraph,duplicateLayers} from '../../src/layers.mjs';

function fixture(t) {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'项目素材 '));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  for(const name of ['vidbricks-project.json','vidbricks-refine.json','public'])
    fs.cpSync(new URL('../'+name,import.meta.url),path.join(root,name),{recursive:true});
  const registry=schema(readProjectManifest(root));
  const {manifest,values,revision}=openProject(root,registry);
  return {root,registry,manifest,values,revision,id:manifest.compositions[0].id};
}
test('concurrent imports keep every file and reject path escapes, reserved names, empty or linked inputs',async t=>{
  const {root,manifest}=fixture(t);
  const insert=(name,content)=>importMedia(root,manifest,name,Readable.from(content));
  const png=red=>PNG.sync.write({width:1,height:1,data:Buffer.from([red,0,0,255])});
  const corrupt=png(1);corrupt[42]^=1;
  for(const bad of ['invalid',png(1).subarray(0,-8),corrupt])
    await assert.rejects(insert('损坏.PNG',bad),/不完整或已损坏/);
  const [a,b]=await Promise.all([insert('晨光.png',png(1)),insert('晨光.png',png(2))]);
  assert.notEqual(a.path,b.path);
  assert.deepEqual(fs.readFileSync(path.join(root,'public',a.path)),png(1));
  for(const name of ['../x.wav','a/b.wav','con.mp4','video.exe',' .jpg','a|b.png'])
    await assert.rejects(insert(name,'wrong'));
  await assert.rejects(insert('a.png',''),/空文件/);
  assert.equal(listMedia(root,manifest).length,4);
  assert.deepEqual(readProjectManifest(root),manifest);
  assert.deepEqual(fs.readdirSync(path.join(root,'public/Media')).sort(),['晨光 (2).png','晨光.png']);
});
test('add, rename, move, retime, duplicate and delete instances without touching media or a sibling',t=>{
  const {root,registry,manifest,values,revision,id}=fixture(t);
  const file={kind:'image',name:'夜色',path:'artwork/night.svg'};
  const a=addLayer({manifest,values},id,{kind:'image',file,frame:15});
  const b=addLayer(a.doc,id,{kind:'image',file,frame:20,pivot:[120,60]});
  const c=addLayer(b.doc,id,{kind:'text',frame:21});
  const original=JSON.stringify(manifest.compositions[0].objects);
  const scene=c.doc.manifest.compositions[0];
  const changed=editProject(registry,c.doc.manifest,values,id,23,[
    {op:'move',id:a.id,value:[11,4]},{op:'scale',id:a.id,value:120},
    {op:'layer',id:a.id,value:{name:'改名',out:62}},{op:'text',id:c.id,value:'价格'}]);
  const duplicate=duplicateLayers(scene,changed.values,[c.id]);
  const deleted=editProject(registry,c.doc.manifest,duplicate.values,id,24,[
    {op:'arrange',id:a.id,value:{ids:[a.id],action:'delete'}}]);
  const data={manifest:c.doc.manifest,values:deleted.values,expected:manifest,revision};
  saveProject(root,registry,data);
  const saved=openProject(root,registry);
  const graph=layerGraph(saved.manifest.compositions[0],saved.values);
  assert(graph.nodes.get(a.id).removed);
  assert.deepEqual(graph.nodes.get(b.id).pivot,[120,60]);
  assert.equal(graph.nodes.get(b.id).cutIn,20);
  assert.equal(saved.values.scales[b.id],undefined);
  assert.equal(saved.values.content[duplicate.ids[0]].text,'价格');
  assert.equal(JSON.stringify(saved.manifest.compositions[0].objects.slice(0,10)),original);
  assert.equal(listMedia(root,saved.manifest).length,2);
  assert.throws(()=>saveProject(root,registry,{...data,revision:saved.revision}),/清单已被其他窗口/);
});

test('文件夹拖入会读完所有批次，跳过非媒体，单项失败不影响后续目录',async()=>{
  const {collectMedia}=await import('../src/editor/insert.mjs');
  const directory=(...batches)=>({isDirectory:true,createReader:()=>({
    readEntries:resolve=>resolve(batches.shift()??[])
  })});
  const image={name:'同名.PNG'};
  const nested=directory([{isFile:true,name:image.name,file:resolve=>resolve(image)}]);
  const root=directory(Array.from({length:100},()=>({name:'skip.txt'})),
    [{isFile:true,name:'bad.wav',file:(_,reject)=>reject(Error('denied'))},nested]);
  const items=[{kind:'file',webkitGetAsEntry:()=>root},{kind:'file',getAsFile:()=>image}];
  const result=await collectMedia({items});
  assert.deepEqual(result.files,[image,image]);
  assert.deepEqual(result.failed,['bad.wav · denied']);
  assert.equal(result.skipped,100);
});

test('目录选择仅上传文件名，支持混合媒体和空列表',async()=>{
  const {collectMedia}=await import('../src/editor/insert.mjs');
  const files=['同名.mp4','同名.mp4','原声.wav','封面.jpg'].map((name,i)=>({name,webkitRelativePath:i+'/'+name}));
  assert.deepEqual(await collectMedia({files:[...files,{name:'.DS_Store'}]}),{files,failed:[],skipped:1});
  assert.deepEqual(await collectMedia({files:[]}),{files:[],failed:[],skipped:0});
});

test('保留 # 和 %，同名文件不覆盖，Windows 禁用字符单独处理',async t=>{
  const {importName}=await import('../src/editor/insert.mjs');
  const {root,manifest}=fixture(t);
  const insert=name=>importMedia(root,manifest,importName(name),Readable.from(name));
  const first=await insert('Excellent#21003.mp3');
  const next=await insert('Excellent#21003.mp3');
  assert.equal(first.name,'Excellent#21003.mp3');
  assert.equal(next.path,first.path);
  assert.equal(next.reused,true);
  const separate=await importMedia(root,manifest,first.name,Readable.from(first.name),{reuse:false});
  assert.equal(separate.name,'Excellent#21003 (2).mp3');
  assert.equal(fs.readFileSync(path.join(root,manifest.publicDir??'public',first.path),'utf8'),'Excellent#21003.mp3');
  assert.equal(importName('音效%20?.wav'),'音效%20_.wav');
  assert.equal(importName('CON.mp3'),'_CON.mp3');
  assert.throws(()=>importName('.hidden.mp3'));
  assert.throws(()=>importName('音'.repeat(75)+'.wav'));
});

test('含 # 和字面百分号的素材可读取、保存并重新打开',async t=>{
  const {root,manifest,registry,values,revision,id}=fixture(t);
  const name='100%#%23.svg';
  const file=await importMedia(root,manifest,name,Readable.from('<svg/>'));
  const url=assetUrl(file.path);
  assert.equal(url,'/assets/Media/100%25%23%2523.svg');
  assert.equal(readMedia(root,manifest,url)[1].toString(),'<svg/>');
  assert.equal(readMedia(root,manifest,'/assets/Media/%2e%2e/file.svg'),undefined);
  const {doc}=addLayer({manifest,values},id,{kind:'image',file,frame:0});
  saveProject(root,registry,{...doc,expected:manifest,revision});
  const saved=openProject(root,registry);
  assert(JSON.stringify(saved.manifest).includes(file.path));
  assert(listMedia(root,saved.manifest).some(item=>item.name===name));
});

test('相同内容并发导入只占一份，不复用不同格式、已移除或已修改的素材',async t=>{
  const {root,manifest}=fixture(t);
  const put=(name,bytes='abc')=>importMedia(root,manifest,name,Readable.from(bytes));
  const both=await Promise.all([put('一.wav'),put('二.wav')]);
  assert.equal(both[0].path,both[1].path);
  assert.equal(both.filter(file=>file.reused).length,1);
  const original=both[0].path;
  assert.notEqual((await put('三.mp3')).path,original);
  fs.writeFileSync(path.join(root,'public',original),'xyz');
  const next=await put('四.wav');
  assert.notEqual(next.path,original);
  manifest.resources={assets:{[next.path]:{removed:true}}};
  assert.notEqual((await put('五.wav')).path,next.path);
  assert.equal(fs.readFileSync(path.join(root,'public',original),'utf8'),'xyz');
});

test('并行导入等待解码结果，检查失败不发布、不复用、不保留临时文件',async t=>{
  const {root,manifest}=fixture(t);
  const dir=path.join(root,'public/Media');
  const send=approval=>importMedia(root,manifest,'片段.mp4',Readable.from('sample'),{approval});
  const gate=Promise.withResolvers();
  const pending=send(gate.promise);
  assert(!fs.existsSync(path.join(dir,'片段.mp4')));
  gate.resolve(false);
  await assert.rejects(pending,/检查未完成/);
  assert.deepEqual(fs.readdirSync(dir),[]);
  await send(Promise.resolve(true));
  await assert.rejects(send(Promise.resolve(false)),/检查未完成/);
  assert.deepEqual(fs.readdirSync(dir),['片段.mp4']);
});

test('声明长度超过文件大小时拒绝截断的 WAV 和 MP4，不读取整份素材',async()=>{
  const {checkImport}=await import('../src/editor/insert.mjs');
  for(const [name,header] of [['音频.wav','524946460010000057415645'],['视频.mp4','0000000866747970000100006d646174']]){
    const file=new File([Buffer.from(header,'hex')],name);
    await assert.rejects(checkImport(file),/文件结尾缺少内容/);
  }
});

test('音视频抽查中段、后段和结尾，失败时给出播放位置并释放解码器',async t=>{
  const {checkImport}=await import('../src/editor/insert.mjs');
  const previous=globalThis.document;
  t.after(()=>{if(previous)globalThis.document=previous;else delete globalThis.document;});
  for(const [name,broken,time] of [['中段.webm',1,'0:30'],['后段.mp3',3,'0:51'],['片尾.wav',4,'0:59']]){
    const seeks=[];
    let released=false;
    globalThis.document={createElement:()=>({
      duration:60,readyState:4,videoWidth:720,
      set src(url){queueMicrotask(()=>this.onloadeddata());},
      set currentTime(value){
        seeks.push(value);
        queueMicrotask(()=>seeks.length===broken?this.onerror():this.onseeked());
      },
      removeAttribute(){},load(){released=true;}
    })};
    await assert.rejects(checkImport(new File(['fixture'],name)),new RegExp(time+' 附近'));
    assert.equal(seeks.length,broken);
    assert(released);
  }
});
