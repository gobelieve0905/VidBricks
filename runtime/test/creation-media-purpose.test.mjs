import './offline-environment.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {mediaRevisions,taskMedia,taskMediaBindings} from '../../src/task-media.mjs';
import {authoring} from '../../src/authoring-session.mjs';
import {hash} from '../../src/files.mjs';
import {createAgentDraft} from '../../src/agent-draft.mjs';
import {productionEvidence} from '../production-evidence.mjs';
import {fixture} from './creation-case.mjs';

function project(old=false){
  const root=fs.mkdtempSync(path.join(process.env.VIDBRICKS_HOME,'media-purpose-'));
  const {id,doc}=fixture(root,old);
  const file=name=>path.join(root,'public',name);
  const bindings=(task,input)=>taskMediaBindings(root,doc.manifest,task,input);
  const assets=task=>taskMedia(root,doc.manifest,task);
  return {root,id,doc,file,bindings,assets};
}

test('展览海报按编辑器引用路径区分同名素材，未定位的用途不分配给任一原件',()=>{
  const {file,bindings,assets}=project();
  const paths=['archive/front.svg','poster/front.svg'];
  for(const [i,name] of paths.entries()){
    fs.mkdirSync(path.dirname(file(name)));
    fs.copyFileSync(file('gel-'+i+'.svg'),file(name));
  }
  const token='@【素材 · front.svg】',second='@【Media · front.svg · poster/front.svg】';
  const ref='仅参考风格 '+token,omit='Do not use '+second;
  const task={prompt:'制作展览海报。'+ref+'，'+omit+'.',references:paths,userReferences:paths,
    userReferenceOnly:[paths[0]],userExcluded:[paths[1]],required:paths,
    mentions:[{type:'asset',name:'front.svg',token,path:paths[0]}]};
  const original=structuredClone(task);
  const rows=bindings(task);
  assert.deepEqual(rows.map(r=>[r.path,r.source,r.purpose,r.quote,r.role,r.reference,r.required]),[
    [paths[0],'user','reference-only',ref,'style',true,false],
    [paths[1],'user','excluded',omit,'excluded',false,false]
  ]);
  assert.deepEqual(rows.map(r=>r.purposeHint),['reference-only','excluded']);
  assert.ok(rows[0].referenceOnly&&rows[1].excluded&&rows.every(row=>!row.userRequired));
  assert.notEqual(rows[0].version,rows[1].version);
  const inventory=assets(task);
  for(const row of rows){
    const entry=inventory.find(f=>f.path===row.path);
    for(const k of Object.keys(row))assert.equal(entry[k],row[k]);
  }
  assert.equal(inventory.find(f=>f.path==='gel-0.svg').purpose,'unknown');
  assert.deepEqual(task,original);
  for(const mentions of [[],paths.map(path=>({type:'asset',path,token}))]){
    const ambiguous=bindings({prompt:ref,references:paths,userReferences:paths,mentions});
    assert.ok(ambiguous.every(r=>r.role==='reference'&&!r.quote&&!r.purposeHint&&!r.referenceOnly));
  }
});

test('声音导览区分指定原声、作者提案与未指定素材，不把文字提示写成约束',()=>{
  const {bindings,assets}=project(true);
  const voice='hit.wav',cover='gel-1.svg';
  const task={prompt:'制作声音导览。@【素材 · hit.wav】 必须使用',
    authorBrief:'不要使用 @【素材 · hit.wav】，Use @【Media · gel-1.svg】 as a style reference only.',
    userRequired:[voice],required:[voice],excluded:[voice],references:[cover]};
  const [ref,sound]=bindings(task);
  assert.equal(sound.userRequired,true);
  assert.deepEqual([sound.source,sound.purpose,sound.required,sound.excluded,sound.hintSource,sound.purposeHint],
    ['user','required',true,false,'user','required']);
  assert.deepEqual([ref.source,ref.purpose,ref.hintSource,ref.purposeHint,ref.role,ref.referenceOnly],
    ['agent','reference','agent','reference-only','reference',false]);
  const files=assets(task);
  const observed=productionEvidence(files,{}, {assets:[voice]}, {summary:()=>({sources:[],audio:[]})});
  const result=observed.referenced.find(f=>f.path===voice);
  assert.deepEqual([result.source,result.version,result.quote,result.evidence,result.used],
    ['user',sound.version,sound.quote,'unseen',true]);
  assert.equal(bindings({}, {references:[{path:cover}]})[0].source,'agent');
  assert.equal(bindings({references:[cover]})[0].source,'unknown');
  for(const origin of [{userRequired:[]},{declaredBy:'agent'}]){
    const [row]=bindings({...origin,prompt:'Must use @【Media · hit.wav】',required:[voice]});
    assert.deepEqual([row.source,row.required,row.userRequired],['agent',true,false]);
    assert.equal(row.hintSource,origin.declaredBy??'user');
  }
  assert.deepEqual(bindings({prompt:'请自由创作'}),[]);
});

test('中英文引用两侧的提示可改口，否定、局部排除、引语与问句不升级为绑定',()=>{
  const {bindings}=project();
  const references=['gel-2.svg'];
  const cn='@【素材 · gel-2.svg】',en='@【Media · gel-2.svg】';
  const query=prompt=>bindings({references,userReferences:references,prompt})[0];
  for(const [prompt,purpose,role='reference'] of [
    ['仅参考玩法 '+cn,'reference-only','gameplay'],
    ['Use '+en+' only as a style reference.','reference-only','style'],
    ['必须使用 '+cn,'required'],[en+' is optional.','optional'],
    ['Please exclude '+en,'excluded'],[cn+' 不要使用','excluded'],
    ['不要参考玩法 '+cn],[en+' is not a gameplay reference.'],
    ['不要使用 '+cn+' 的原声'],["Don't use "+en+' as an end card.'],
    ['“必须使用” '+cn],['是否必须使用 '+cn+'？'],['What if we exclude '+en+'?'],
    ['仅参考玩法 '+cn+'。\n不要参考玩法 '+en],
    ['必须使用 '+cn+'。\n'+en+' is not required.','optional']
  ]){
    const row=query(prompt);
    assert.deepEqual([row.purposeHint,row.role,row.purpose,row.required,row.excluded,row.referenceOnly],
      [purpose,role,'reference',false,false,false],prompt);
    assert.ok(prompt.includes(row.quote),prompt);
  }
  const old='参考玩法 '+cn+'\n';
  const switched=bindings({references,userReferences:references,prompt:old+'改做课程导览',
    authorBrief:'参考游戏机制 '+en,briefStart:old.length,authorBriefStart:0})[0];
  assert.equal(switched.role,'reference');
  assert.equal(switched.quote,undefined);
});

test('绑定版本不读取媒体字节，等长同时间换源、缺失和恢复不会复用旧身份',t=>{
  const {file,bindings}=project();
  const task={userReferences:['source.mov']},source=file('source.mov'),next=file('next.mov');
  const mtime=new Date(200000000000);
  for(const [i,name] of [source,next].entries()){
    fs.writeFileSync(name,Buffer.alloc(4096,i));
    fs.utimesSync(name,mtime,mtime);
  }
  const read=fs.readFileSync;
  t.mock.method(fs,'readFileSync',function(name,...args){
    assert.notEqual(name,source);
    return read(name,...args);
  });
  const [original]=bindings(task);
  assert.ok(original.version);
  assert.deepEqual(bindings(task),[original]);
  fs.renameSync(next,source);
  const [changed]=bindings(task);
  assert.ok(changed.version);
  assert.notEqual(changed.version,original.version);
  fs.renameSync(source,next);
  assert.equal(bindings(task)[0].version,null);
  if(process.platform!=='win32'){
    fs.symlinkSync(next,source);
    assert.equal(bindings(task)[0].version,null);
    fs.unlinkSync(source);
  }
  fs.renameSync(next,source);
  assert.ok(bindings(task)[0].version);
});

test('清单不打开原件，活动版本读取有界，大文件片段相同也须重新核对完整回执',async t=>{
  const {file,root,doc,bindings}=project();
  const name='interview.mov',source=file(name);
  const data=Buffer.alloc(2*1024*1024,4);
  fs.writeFileSync(source,data);
  const meta=fs.lstatSync(source,{bigint:true}),lstat=fs.lstatSync,read=fs.readSync;
  t.mock.method(fs,'lstatSync',(path,options)=>path===source&&options?.bigint?meta:lstat(path,options));
  let count=0;
  t.mock.method(fs,'readSync',(...args)=>{const n=read(...args);count+=n;return n;});
  const listing={references:[name]};
  assert.ok(bindings(listing)[0].version);
  assert.equal(count,0);
  const task=Object.assign(authoring({},'interview'),listing);
  const [before]=bindings(task);
  assert.ok(before.version);
  assert.ok(count>0&&count<=12*1024,count);
  const check=async()=> (await mediaRevisions(root,{job:doc,assets:new Map()},new Map(),t.signal,
    {sources:[{asset:name}],audio:[]})).get(name);
  const original=await check();
  assert.equal(original,hash(data));
  data[128*1024]^=1;
  fs.writeFileSync(source,data);
  assert.equal(bindings(task)[0].version,before.version);
  const updated=await check();
  assert.notEqual(updated,original);
  assert.equal(updated,hash(data));
  data[data.length-1]^=1;
  fs.writeFileSync(source,data);
  assert.notEqual(bindings(task)[0].version,before.version);
});

test('同一文件身份与时间下原位覆盖图像和音频，活动任务仍刷新，排除项不读取',async t=>{
  const {root,id,doc,file}=project(true);
  const picture='gel-0.svg',voice='hit.wav',excluded='gel-2.svg';
  const head=fs.readFileSync(file(picture)),sound=fs.readFileSync(file(voice));
  const stats=new Map([picture,voice].map(name=>[file(name),fs.lstatSync(file(name),{bigint:true})]));
  const lstat=fs.lstatSync,open=fs.openSync;
  // Reproduce a file system returning the same metadata on every lookup.
  t.mock.method(fs,'lstatSync',(name,options)=>options?.bigint&&stats.has(name)?stats.get(name):lstat(name,options));
  const opened=[];
  t.mock.method(fs,'openSync',(name,...args)=>{opened.push(name);return open(name,...args);});
  const task=await createAgentDraft({root,id,doc,signal:t.signal,prompt:'按海报校对片尾，保留旁白',
    references:[picture],required:[voice],excluded:[excluded]});
  t.after(()=>task.close());
  const read=async(name,args={})=>JSON.parse((await task.execute(name,args)).content[0].text);
  const version=(view,path)=>view.mediaBindings.find(row=>row.path===path).version;
  const before=await read('studio_selection');
  assert.equal((await read('video_task')).taskRevision,before.taskRevision);
  const changed=Buffer.from(head);changed[changed.indexOf('#')+1]=48;
  assert.notDeepEqual(changed,head);
  fs.writeFileSync(file(picture),changed);
  const next=await read('studio_selection');
  assert.notEqual(next.taskRevision,before.taskRevision);
  assert.notEqual(version(next,picture),version(before,picture));
  assert.equal(version(next,voice),version(before,voice));
  sound[Math.floor(sound.length/2)]^=1;
  fs.writeFileSync(file(voice),sound);
  const last=await read('video_task');
  assert.notEqual(version(next,voice),version(last,voice));
  assert.notEqual(next.taskRevision,last.taskRevision);
  assert.equal((await read('studio_selection')).taskRevision,last.taskRevision);
  const assets=await read('video_task',{section:'assets'});
  for(const path of [voice,picture])assert.equal(assets.find(f=>f.path===path).version,version(last,path));
  assert.ok(!opened.includes(file(excluded)));
});

test('任务工具和隔离脚本读到相同的用途、原话与最新文件版本',async t=>{
  const {root,id,doc,file}=project(true);
  const target='gel-0.svg',token='@【素材 · gel-0.svg】';
  const task=await createAgentDraft({root,id,doc,signal:t.signal,prompt:'片尾参考 '+token,
    references:[target],mentions:[{type:'asset',path:target,token}]});
  t.after(()=>task.close());
  const run=async(name,args)=>JSON.parse((await task.execute(name,args)).content[0].text);
  const asset=async()=>(await run('video_task',{section:'assets'})).find(f=>f.path===target);
  const before=await asset();
  assert.equal(before.role,'ending');
  task.revise(token+' 仅参考样式');
  fs.copyFileSync(file('gel-2.svg'),file(target));
  const current=await asset();
  assert.notEqual(current.version,before.version);
  assert.equal(current.quote,token+' 仅参考样式');
  assert.equal(current.role,'style');
  assert.equal(current.required,false);
  const output=await run('video_run',{language:'javascript',
    source:"return JSON.parse(await vb.readText('project/assets.json'));"});
  assert.equal(output.code,0,output.stderr);
  assert.deepEqual(output.result.find(f=>f.path===target),current);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(root,'vidbricks-project.json'))),doc.manifest);
});

test('同一候选复核时，只把匹配当前媒体内容的图像与声音回执归到本版',async t=>{
  const {root,id,doc,file}=project();
  const picture='gel-0.svg',voice='hit.wav';
  const task=await createAgentDraft({root,id,doc,signal:t.signal,prompt:'制作课程标题卡',
    references:[picture,voice],autoSound:false});
  t.after(()=>task.close());
  const run=async(name,args={})=>{
    const result=await task.execute(name,args);
    assert.ok(!result.isError,result.content[0].text);
    return JSON.parse(result.content[0].text);
  };
  const observe=async()=>{
    await run('video_pick',{source:picture,frames:[0]});
    await run('video_audio',{asset:voice,from:0,to:2});
  };
  const verify=async()=>{
    const {observations}=await run('video_verify');
    for(const row of observations.referenced){
      assert.equal(row.version,task.currentContext().mediaBindings.find(r=>r.path===row.path).version);
    }
    return observations;
  };
  await observe();
  await run('video_write',{path:'scene.json',content:JSON.stringify({objects:[
    {kind:'text',id:'lesson',pivot:[320,180],size:[200,60],text:'Chapter 1'}
  ]})});
  const before=await verify();
  assert.equal(before.referenced.find(r=>r.path===picture).evidence,'pixels');
  assert.equal(before.referenced.find(r=>r.path===voice).measured,true);
  fs.copyFileSync(file('gel-2.svg'),file(picture));
  const samples=fs.readFileSync(file(voice));
  samples[56]^=1;
  fs.writeFileSync(file(voice),samples);
  const changed=await verify();
  assert.deepEqual(changed.sources,[]);
  assert.deepEqual(changed.audio,[]);
  assert.ok(changed.referenced.every(r=>r.evidence==='unseen'&&!r.measured));
  for(const row of changed.referenced){
    assert.equal(row.compiledVersion,before.referenced.find(r=>r.path===row.path).version);
    assert.notEqual(row.compiledVersion,row.version);
  }
  await observe();
  const current=await verify();
  assert.equal(current.sources.length,1);
  assert.equal(current.audio.length,1);
  assert.notEqual(current.sources[0].revision,before.sources[0].revision);
  assert.notEqual(current.audio[0].revision,before.audio[0].revision);
  const history=await run('video_task',{section:'evidence'});
  assert.equal(history.sources.length,2);
  assert.equal(history.audio.length,2);
});
