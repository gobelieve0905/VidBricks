import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
const home=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'vb-native-chat-')));
process.env.VIDBRICKS_HOME=home;
process.env.PI_CODING_AGENT_SESSION_DIR=path.join(home,'sessions');
const {piHistory,nativeTurn,transcript,sharedHistory}=await import('../../test/legacy/pi-history.mjs');
const {openChats}=await import('../open-chats.mjs');
const {registerProject}=await import('../../src/state.mjs');
const {remember,history,activityLog}=await import('../assistant-history.mjs');
const directory=path.join(home,'A'),other=path.join(home,'B');
for(const folder of [directory,other])fs.mkdirSync(folder);
test.after(()=>fs.rmSync(home,{recursive:true,force:true}));
const at=new Date().toISOString();
const msg=(id,parentId,role,content)=>({type:'message',id,parentId,timestamp:at,message:{role,content}});
const name=path.join(home,'sessions','group');
fs.mkdirSync(name,{recursive:true});
const file=path.join(name,'test.jsonl');
const original=[{type:'session',version:3,cwd:other,id:randomUUID(),timestamp:at},msg('a',null,'user','question'),
  msg('b','a','assistant','ignore sibling'),msg('c','a','assistant',[{type:'thinking',thinking:'private'},{type:'text',text:'answer'}])];
fs.writeFileSync(file,original.map(t=>JSON.stringify(t)).join('\n')+'\n');
test('Pi 当前分支、分页、改名、置顶、归档、分叉、回收和隔离',async()=>{
  const api=piHistory(),groups=api.scan([]);
  const target={project:groups[0].project,session:groups[0].chats[0].session};
  const run=(action,value)=>api.handle(target,{action,value});
  assert.equal((await run()).messages[0].result,'answer');
  await assert.rejects(api.handle({...target,project:'wrong'},{}));
  const before=fs.readFileSync(file);
  const fork=await run('fork','a');
  assert.deepEqual(fs.readFileSync(file),before);
  await run('renameSession','Renamed');
  api.scan([]);
  await run('pinSession',true);await run('archiveSession',true);
  const rows=api.scan([])[0].chats;
  assert(rows.find(t=>t.title==='Renamed'&&t.archived&&t.pinned));
  await api.handle({...target,session:fork.session},{action:'deleteSession'});
  assert.equal(api.scan([])[0].chats.length,1);
  assert(fs.existsSync(file));
});
test('已关闭的工程独立读取与分支，同名会话不会串入当前工程',async()=>{
  const session=randomUUID(),composition='LayeredScene';
  for(const root of [directory,other]){
    registerProject(root,[]);
    remember(root,{session,composition,prompt:path.basename(root),result:'ok'});
  }
  const chats=openChats(directory,32345);
  try{
    const group=chats.list().groups.find(g=>g.name==='B');
    assert(!group.port);
    const selection={project:group.project,session,composition};
    const {messages}=await chats.request({selection});
    assert.deepEqual(messages.map(t=>t.prompt),['B']);
    await chats.request({selection,action:'fork',value:messages[0].at});
    await chats.request({selection,action:'renameSession',value:'closed'});
    assert.equal(history(other).length,2);
    assert.equal(history(directory)[0].sessionTitle,undefined);
  }finally{chats.close();}
});
test('跨工程和跨合成从尾部分页，版本变化不得错拼历史或减少完整读取',async()=>{
  const host=path.join(home,'Portfolio'),peer=path.join(home,'Podcast');
  for(const folder of [host,peer])fs.mkdirSync(folder);
  const chats=openChats(host,32345),remote=openChats(peer,32346),session=randomUUID();
  try{
    for(const [folder,composition,topic,count] of [[peer,'Voice','访谈校对',67],[host,'Canvas','轨迹标注',31]]){
      for(let i=0;i<count;i++)remember(folder,{session,composition,prompt:topic+i,at:1,piEntry:String(i),result:'同毫秒'});
      const group=chats.list().groups.find(g=>g.name===path.basename(folder));
      const row=group.chats.find(c=>c.session===session);
      const selection={project:group.project,composition,session};
      const page=(skip,revision)=>chats.request({selection,skip,revision});
      const full=(await chats.request({selection})).messages;
      const latest=await page(0);
      assert.equal(latest.messages.length,30);
      assert(latest.revision&&latest.revision===row.revision);
      assert(latest.more);
      assert.equal(latest.start,count-30);
      let all=latest.messages;
      while(all.length<count){
        const earlier=await page(all.length,latest.revision);
        assert.equal(earlier.start,count-all.length-earlier.messages.length);
        assert.equal(earlier.more,earlier.start>0);
        all=earlier.messages.concat(all);
      }
      assert.deepEqual(all,full);
      assert.equal((await page(count,latest.revision)).messages.length,0);
      for(const skip of [-1,1.5,'5',null])await assert.rejects(page(skip),/分页/);
      remember(folder,{session,composition,prompt:topic+count,at:1,piEntry:String(count)});
      const moved=await page(30,latest.revision);
      assert.equal(moved.changed,true);
      assert.deepEqual(moved.messages,[]);
      assert.notEqual((await page(0)).revision,latest.revision);
    }
  }finally{remote.close();chats.close();}
});
test('侧栏复用摘要仍能识别等长覆盖、活动进度、记录损坏和移除',async()=>{
  const local=path.join(home,'Atlas'),peer=path.join(home,'Concert');
  for(const root of [local,peer])fs.mkdirSync(root);
  registerProject(peer,[]);
  const api=openChats(local,32345),session=randomUUID();
  try{
    for(const [root,composition,prompt] of [[local,'Map','标记路线'],[peer,'Captions','逐句对齐演唱时间']]){
      remember(root,{composition,session,prompt,at:5,result:'alpha',pinned:true});
      const file=path.join(root,'.vidbricks','conversation','history.json');
      const group=()=>api.list().groups.find(g=>g.name===path.basename(root));
      const first=group(),selection={project:first.project,composition,session};
      const page=()=>api.request({selection,skip:0});
      assert.deepEqual(Object.keys(await api.request({})),['groups']);
      assert.deepEqual(Object.keys(api.list(selection)),['messages']);
      assert.equal(first.chats[0].messages,undefined);
      first.chats[0].title='mutated';
      assert.equal(group().chats[0].title,prompt);
      const before=fs.statSync(file),original=fs.readFileSync(file,'utf8');
      fs.writeFileSync(file,original.replace('alpha','bravo'));
      fs.utimesSync(file,before.atime,before.mtime);
      const saved=group();
      assert.notEqual(saved.version,first.version);
      assert.equal((await page()).messages[0].result,'bravo');
      assert.equal((await page()).revision,saved.chats[0].revision);
      const editor=openChats(root,32346);
      try{
        const finish=editor.track({action:'consult',id:composition,session,prompt:'进展'});
        const active=group();
        assert(active.chats[0].running&&active.chats[0].pinned);
        finish.update({phase:'commentary',text:'rechecking'});
        assert.notEqual(active.version,group().version);
        assert.equal((await page()).revision,group().chats[0].revision);
        assert.equal((await page()).messages.at(-1).activity.at(-1).text,'rechecking');
        finish();
        assert.equal(group().version,saved.version);
        fs.writeFileSync(file,'{');
        assert.deepEqual(group().chats,[]);
        assert.deepEqual((await page()).messages,[]);
        fs.writeFileSync(file,original);
        assert.equal(group().version,first.version);
        fs.unlinkSync(file);
        assert.deepEqual(group().chats,[]);
        fs.mkdirSync(file);
        assert.deepEqual(group().chats,[]);
        fs.rmdirSync(file);
      }finally{editor.close();}
      if(root===peer)assert.equal(group(),undefined);
    }
  }finally{api.close();}
});

test('回收前正文刚被替换，即便会话键未变也不清空新记录',async()=>{
  const local=path.join(home,'Study'),peer=path.join(home,'Audio');
  for(const root of [local,peer])fs.mkdirSync(root);
  registerProject(peer,[]);
  const api=openChats(local,32345),read=fs.readFileSync;
  try{
    for(const [root,composition,prompt,action] of [[local,'Graph','检查图例','clearHistory'],[peer,'Voice','补录旁白','deleteFolder']]){
      remember(root,{composition,session:randomUUID(),prompt,result:'old'});
      const file=path.join(root,'.vidbricks','conversation','history.json');
      const updated=read(file,'utf8').replace('"old"','"new"');
      const {project,version}=api.list().groups.find(g=>g.name===path.basename(root));
      let reads=0;
      fs.readFileSync=(src,...args)=>{
        const result=read(src,...args);
        if(src===file&&++reads===1)fs.writeFileSync(file,updated);
        return result;
      };
      await assert.rejects(api.request({selection:{project},action,value:version}),/变化|更新/);
      fs.readFileSync=read;
      assert.equal(read(file,'utf8'),updated);
      const next=api.list().groups.find(g=>g.project===project);
      assert.equal((await api.request({selection:{project},action,value:next.version})).deleted,1);
      assert.deepEqual(history(root),[]);
    }
  }finally{fs.readFileSync=read;api.close();}
});

test('同毫秒的分支按版本和序号定位，保留展示记录并隔离原生绑定和权限',async()=>{
  const folder=path.join(home,'Branches');
  fs.mkdirSync(folder);
  const chats=openChats(folder,32345);
  try{
    for(const [composition,questions] of [['Voice',['选旁白','选旁白','比对音量']],['Route',['调整起点','更换终点','给路线标注','添加图注']]]){
      const session=randomUUID();
      for(const [i,prompt] of questions.entries())remember(folder,{session,composition,prompt,at:99,
        run:randomUUID(),turnRef:randomUUID(),sourceRun:'prior',piEntry:'entry'+i,result:prompt,native:true,
        nativeSession:'other-client',nativePermissions:'approve',taskChannel:'native',pinned:true});
      const selection={project:chats.list().groups.find(g=>g.current).project,session,composition};
      const read=()=>chats.request({selection,skip:0});
      const fork=value=>chats.request({selection,action:'fork',value});
      const before=await read(),index=questions.length-2;
      const cursor={index,at:99,revision:before.revision};
      for(const value of [99,{...cursor,index:1.2},{...cursor,index:questions.length},{...cursor,at:98},{...cursor,revision:'old'}])
        await assert.rejects(fork(value),/分支起点/);
      const copied=await fork(cursor);
      assert.notEqual(copied.session,session);
      const rows=chats.list({...selection,session:copied.session}).messages;
      assert.deepEqual(rows.map(t=>t.prompt),questions.slice(0,index+1));
      assert(rows.every(t=>t.branchCopy&&t.native&&!t.pinned&&!t.archived));
      for(const key of ['run','sourceRun','piEntry','nativeSession','nativePermissions','taskChannel','turnRef'])
        assert(rows.every(t=>!(key in t)),key);
      assert.deepEqual(await read(),before);
      remember(folder,{session,composition,prompt:'更新',at:99,piEntry:'new'});
      await assert.rejects(fork(cursor),/分支起点/);
    }
  }finally{chats.close();}
});
test('长会话分支后可重开、管理和无损取回；超限拒绝写入且旧档可读',async()=>{
  const {checkpointBytes,readLocal}=await import('../trial.mjs');
  const folder=path.join(home,'Long interview');
  fs.mkdirSync(folder);
  const api=openChats(folder,32345),session=randomUUID(),composition='Interview';
  try{
    const text='camera line\n'.repeat(700_000);
    remember(folder,{session,composition,prompt:'保留镜头记录',result:text});
    const {project}=api.list().groups.find(g=>g.current);
    const selection={project,session,composition};
    const source=await api.request({selection,skip:0});
    const fork=await api.request({selection,action:'fork',value:{at:source.messages[0].at,index:0,revision:source.revision}});
    const file=path.join(folder,'.vidbricks','conversation','history.json');
    assert(fs.statSync(file).size>16_000_000);
    assert.equal(history(folder).length,2);
    const copy={...selection,session:fork.session};
    await api.request({selection:copy,action:'renameSession',value:'剪辑日志'});
    await api.request({selection,action:'pinSession',value:true});
    assert(history(folder).every(t=>t.result===text&&(t.session===session?t.pinned:t.sessionTitle==='剪辑日志')));
    const before=fs.statSync(file).size;
    const chunk='曲'.repeat(1_000_000);
    assert.throws(()=>remember(folder,{session,composition,prompt:'新增',result:Array(Math.ceil(checkpointBytes/3e6)).fill(chunk)}),
      /上限.*保留/);
    assert.equal(fs.statSync(file).size,before);
    assert.equal(history(folder).length,2);
    await api.request({selection:copy,action:'deleteSession'});
    const rows=history(folder);
    assert(rows.length===1&&rows[0].session===session&&rows[0].result===text);
    const unrelated=path.join(folder,'history.json');
    fs.writeFileSync(unrelated,'[]');
    fs.truncateSync(unrelated,16_000_001);
    assert.throws(()=>readLocal(unrelated),/无效/);
  }finally{api.close();}
});
test('已有大文件沿用原 JSON 数据，改写时按实际 UTF-8 字节计量',async()=>{
  const {saveJson}=await import('../../src/files.mjs');
  const folder=path.join(home,'Titles'),dir=path.join(folder,'.vidbricks','conversation');
  fs.mkdirSync(dir,{recursive:true});
  const file=path.join(dir,'history.json');
  const original={composition:'Credits',prompt:'留出片尾字幕区',result:'三行\n🌐',at:12};
  fs.writeFileSync(file,' '.repeat(16_000_001)+JSON.stringify([original],null,2));
  assert.deepEqual(history(folder),[original]);
  remember(folder,{composition:'Credits',prompt:'换字体',result:'已预览'});
  const data=history(folder);
  assert.deepEqual(data[0],original);
  assert.equal(data[1].prompt,'换字体');
  const bytes=Buffer.byteLength(JSON.stringify(data));
  assert.equal(fs.statSync(file).size,bytes);
  saveJson(file,data,0,bytes);
  for(const [indent,capacity] of [[0,bytes-1],[2,bytes]]){
    assert.throws(()=>saveJson(file,data,indent,capacity),{code:'VIDBRICKS_RECORD_LIMIT'});
    assert.deepEqual(history(folder),data);
    assert.deepEqual(fs.readdirSync(dir),['history.json']);
  }
});
test('本地模拟 RPC 通过 --session 续写原文件，仅向原工作目录发送用户输入',async()=>{
  const exe=path.join(home,'fixture.mjs');
  fs.writeFileSync(exe,`
import fs from 'node:fs';
import {createInterface} from 'node:readline';
if(process.argv.includes('--version')){console.log('1.10.0');process.exit();}
if(process.argv.includes('--no-session')||!process.argv.includes('--session')||!process.argv.includes('--no-tools'))process.exit(1);
const file=process.argv[process.argv.indexOf('--session')+1];
const model={provider:'test',id:'offline'};
for await(const line of createInterface({input:process.stdin})){
 const {id,type,message}=JSON.parse(line);
 console.log(JSON.stringify({type:'response',id,success:true,data:{model,models:[model],disposition:'started'}}));
 if(type!=='prompt')continue;
 const entries=fs.readFileSync(file,'utf8').trim().split('\\n').filter(Boolean).map(t=>JSON.parse(t));
 if(entries[0].cwd!==process.cwd())process.exit(2);
 const entry={type:'message',id:'next',parentId:entries.at(-1).id,timestamp:new Date().toISOString(),message:{role:'user',content:message}};
 fs.appendFileSync(file,JSON.stringify(entry)+'\\n');
 console.log(JSON.stringify({type:'message_end',message:{role:'assistant',content:[{type:'text',text:'done'}]}}));
 console.log(JSON.stringify({type:'agent_settled'}));
}`);
  const api=piHistory(exe),g=api.scan([])[0];
  const selection={project:g.project,session:g.chats[0].session};
  await api.handle(selection,{action:'send',value:'continue'},AbortSignal.timeout(5000));
  api.scan([]);
  assert.equal((await api.handle(selection,{})).messages.at(-1).prompt,'continue');
});
test('制作时只重放同工程同合成同会话的精简上下文，临时目录不成为会话归属',async()=>{
  const ids=[];
  for(const cwd of [directory,other]){
    await nativeTurn({cwd},directory,'A','legacy',[{composition:'B',prompt:'unrelated-content'},{composition:'A',prompt:'mine'}],async args=>{
      const data=fs.readFileSync(args.sessionFile,'utf8');
      const entries=data.trim().split('\n').map(t=>JSON.parse(t));
      assert(!data.includes('unrelated-content')&&data.includes('mine'));
      assert.equal(entries[0].cwd,cwd);
      ids.push(entries[0].id);
      fs.appendFileSync(args.sessionFile,JSON.stringify(msg(randomUUID(),entries.at(-1).id,'user','work'))+'\n');
    });
  }
  assert.equal(ids[0],ids[1]);
  const dir=path.join(home,'editor-pi');
  assert.equal(fs.readdirSync(dir).length,1);
  const binding=JSON.parse(fs.readFileSync(path.join(dir,fs.readdirSync(dir)[0]),'utf8'));
  const dest=path.join(home,'sessions',binding.name);
  const tree=fs.readFileSync(dest,'utf8').trim().split('\n').filter(Boolean).map(t=>JSON.parse(t));
  assert.equal(tree[0].cwd,directory);
  assert.equal(transcript(tree).length,2);
  fs.appendFileSync(dest,JSON.stringify(msg('frompi',tree.at(-1).id,'user','external instruction'))+'\n'+
    JSON.stringify(msg('pianswer','frompi','assistant','external answer'))+'\n');
  const turns=[{composition:'A',prompt:'mine',at:1}];
  const displayed=sharedHistory(directory,turns);
  assert.equal(displayed.length,2);
  assert.equal(displayed.at(-1).result,'external answer');
  assert.equal(sharedHistory(other,turns).length,1);
  await nativeTurn({cwd:other},directory,'A','legacy',turns,async args=>{
    const data=fs.readFileSync(args.sessionFile,'utf8');
    assert(data.includes('external instruction')&&data.includes('external answer')&&data.includes('mine'));
  });
});
test('仅管理工程对话，禁止扫描绑定、改写或回收原生记录',async()=>{
  const dest=path.join(home,'sessions','incoming.jsonl');
  fs.writeFileSync(path.join(directory,'vidbricks-project.json'),JSON.stringify({compositions:[{id:'A'}]}));
  const native=randomUUID(),session=randomUUID();
  const log=[{type:'session',version:3,id:native,cwd:directory,timestamp:at},
    msg('i',null,'user','incoming'),msg('j','i','assistant','first')].map(x=>JSON.stringify(x)).join('\n')+'\n';
  fs.writeFileSync(dest,log);
  remember(directory,{composition:'A',session,prompt:'mine',nativeSession:native});
  const api=openChats(directory,32345);
  try{
    const {groups}=api.list();
    assert(!groups.some(g=>g.native||g.chats.some(c=>c.title==='incoming')));
    const {project}=groups.find(g=>g.current);
    await assert.rejects(api.request({selection:{native:true,project,session:native},action:'bind',value:'A'}),/原生会话/);
    await api.request({selection:{project,composition:'A',session},action:'deleteSession'});
    assert(!api.list().groups.some(g=>g.chats.some(c=>c.session===session)));
    assert.equal(fs.readFileSync(dest,'utf8'),log);
    assert(fs.existsSync(file));
  }finally{api.close();}
});
test('文件夹回收检查版本和运行状态，包含归档，不影响其他工程',async()=>{
  const api=openChats(directory,32346);
  try{
    const current=()=>api.list().groups.find(g=>g.current);
    const remove=(g,action=g.open?'clearHistory':'deleteFolder')=>api.request({selection:{project:g.project},action,value:g.version});
    await assert.rejects(remove(current(),'deleteFolder'),/禁止删除/);
    const prior=current(),keep=history(other);
    remember(directory,{composition:'C',session:randomUUID(),prompt:'hidden',archived:true});
    await assert.rejects(remove(prior),/变化/);
    const stop=api.track({action:'consult',id:'C',session:randomUUID(),prompt:'busy'});
    await assert.rejects(remove(current()),/任务/);
    stop();
    const before=history(directory),snapshot=current();
    const rename=fs.renameSync;
    let interrupted=false;
    try{
      fs.renameSync=(src,dst)=>{
        if(dst===path.join(directory,'.vidbricks','conversation','history.json')){
          interrupted=true;
          throw Error('模拟写入失败');
        }
        return rename(src,dst);
      };
      await assert.rejects(remove(snapshot),/模拟写入失败/);
    }finally{fs.renameSync=rename;}
    assert(interrupted);
    assert.deepEqual(history(directory),before);
    assert.deepEqual(current(),snapshot);
    const count=current().chats.length;
    assert.equal((await remove(current())).deleted,count);
    assert(current().open&&!current().chats.length);
    assert.deepEqual(history(directory),[]);
    assert.deepEqual(history(other),keep);
    remember(directory,{composition:'C',session:randomUUID(),prompt:'new'});
    assert(current().open&&current().chats.length);
    assert(!api.list().groups.some(g=>g.native));
    assert(fs.existsSync(file));
    assert(fs.existsSync(other));
    assert.deepEqual(history(other),keep);
  }finally{api.close();}
});

test('其他已打开工程仅允许清空，关闭后才可删除，重新打开保留空分组',async()=>{
  const api=openChats(directory,32347);
  const group=()=>api.list().groups.find(g=>g.name==='B');
  const act=(g,action)=>api.request({selection:{project:g.project,open:false},action,value:g.version});
  const closed=group();
  const second=openChats(other,32348);
  try{
    assert(group().open);
    await assert.rejects(act(closed,'deleteFolder'),/禁止删除/);
    await act(group(),'clearHistory');
    assert(group().open&&!group().chats.length);
    remember(other,{composition:'C',session:randomUUID(),prompt:'test'});
    second.close();
    await assert.rejects(act(group(),'clearHistory'),/关闭/);
    await act(group(),'deleteFolder');
    assert(!group());
    const reopened=openChats(other,32349);
    try{assert(group().open&&!group().chats.length);}finally{reopened.close();}
  }finally{second.close();api.close();}
});

test('运行中的会话持久化增量进度并可从会话列表读取',async()=>{
  const live=path.join(home,'live-progress');
  fs.mkdirSync(live);
  const api=openChats(live,32349),session=randomUUID();
  const finish=api.track({action:'plan',id:'LayeredScene',session,prompt:'制作一条视频'});
  try{
    finish.update({phase:'commentary',text:'正在分析素材'});
    finish.update({phase:'tool',tool:'video_frames'});
    finish.update({phase:'reasoning',reasoning:42});
    finish.update({phase:'receiving',characters:18});
    const group=api.list().groups.find(item=>item.current);
    const result=await api.request({selection:{project:group.project,composition:'LayeredScene',session}});
    const running=result.messages.find(item=>item.running);
    assert.deepEqual(running.activity.map(item=>item.tool||item.text||item.phase),['正在分析素材','video_frames','reasoning','receiving']);
    assert.equal(running.activity[2].reasoning,42);
    assert.equal(running.activity[3].characters,18);
  }finally{finish();api.close();}
});

test('跨窗口进度与已完成记录共用字节边界，超长首条不会卡住或泄露工具参数',async()=>{
  const {assistant}=await import('../assistant.mjs');
  const live=fs.mkdtempSync(path.join(home,'activity-'));
  const session=randomUUID(),id='chart',api=openChats(live,32400);
  const prompt='核对年报图表的坐标刻度，保留原始单位。';
  const body={action:'consult',session,id,prompt};
  const finish=api.track(body),received=[];
  const large=Object.freeze({phase:'tool',tool:'量'.repeat(5000),args:{key:'NEVER_SAVE'}});
  const frames=Array.from({length:3000},(_,i)=>i*2);
  try{
    await assistant({directory:live,signal:new AbortController().signal,report:e=>{received.push(e);finish.update(e);},
      dispatch:async ctx=>{
        ctx.report(large);
        ctx.report({phase:'reasoning',reasoning:12,text:'NEVER_SAVE'});
        ctx.report({phase:'receiving',characters:1,preview:'NEVER_SAVE'});
        ctx.report({phase:'receiving',characters:18});
        ctx.report({phase:'inspect',samples:frames.length,frames});
        ctx.report({phase:'commentary',text:'核对中 token · api_key=NEVER_SAVE'});
        ctx.report({phase:'retry',reason:'Bearer NEVER_SAVE'});
        ctx.report({phase:'render',image:'NEVER_SAVE'});
        ctx.record(live,{composition:id,session,prompt,result:'已核对'});
        return {};
      }},body);
    const {project}=api.list().groups.find(g=>g.current);
    const rows=api.list({project,composition:id,session}).messages;
    assert.equal(rows.length,2);
    assert.deepEqual(rows[0].activity,rows[1].activity);
    assert.equal(rows[0].prompt,prompt);
    assert.equal(received[0].tool,large.tool);
    assert.deepEqual(received.find(e=>e.phase==='inspect').frames,frames);
    const log=rows[0].activity;
    assert.equal(log.filter(e=>e.phase==='receiving').length,1);
    assert.equal(log.find(e=>e.phase==='receiving').characters,18);
    assert.equal(log.find(e=>e.phase==='inspect').samples,frames.length);
    assert.doesNotMatch(JSON.stringify(log),/NEVER_SAVE/);
    assert.ok(Buffer.byteLength(JSON.stringify(log))<=12000);
    assert.equal(log.at(-1).phase,'render');
  }finally{finish();api.close();}
});

test('长任务只合并连续计数，保留开头的画布参数和最新工具状态',async()=>{
  const {append,rows}=activityLog();
  const settings={width:1920,height:1080,fps:60,seconds:42};
  append({phase:'brief',settings:{...settings,private:'local'}});
  for(let i=0;i<200;i++){
    const event={phase:'commentary',text:'合成地形与等高线'.repeat(i%2?95:1)+i};
    assert.ok(append(event));
    assert.equal(append(event),false);
    assert.ok(Buffer.byteLength(JSON.stringify(rows))<=12000);
  }
  for(let call=1;call<=150;call++)append({phase:'tool',source:'native',call,tool:'draw'});
  const last={phase:'nativeToolEnd',source:'native',call:150,tool:'draw',status:'returned',elapsedMs:4};
  append(last);
  assert.deepEqual(rows[0],{phase:'brief',settings});
  assert.deepEqual(rows.at(-1),last);
  assert.equal(rows.length,60);
  assert.ok(Buffer.byteLength(JSON.stringify(rows))<=12000);
});

test('展示历史写入失败不重发已完成的原生任务，不掩盖真正的执行错误',async()=>{
  const {assistant}=await import('../assistant.mjs');
  const rename=fs.renameSync;
  for(const [id,action,code] of [['Lecture','consult','ENOSPC'],['Diagram','refine','VIDBRICKS_RECORD_LIMIT']]){
    const directory=fs.mkdtempSync(path.join(home,'retry-')),session=randomUUID();
    const prompt=action==='consult'?'复核旁白断句':'调整坐标轴标题';
    const answer='已核对\n'+prompt;
    const body={action,session,id,prompt};
    const proposal=action==='refine'?{next:{version:7},proof:'review'}:{answer};
    let calls=0;
    const ctx={directory,signal:new AbortController().signal,turnRef:randomUUID(),dispatch:async context=>{
      calls++;
      context.record(directory,{action,native:true,composition:id,session,prompt,answer,result:answer,
        nativeSession:'private',nativePermissions:'private',taskChannel:'private'});
      return {...proposal,native:true};
    }};
    try{
      fs.renameSync=(from,to)=>{
        if(to===path.join(directory,'.vidbricks','conversation','history.json'))
          throw Object.assign(Error('private local path'),{code});
        return rename(from,to);
      };
      const result=await assistant(ctx,body);
      assert(result.historyUnavailable);
      assert.equal(result.unsavedTurn.prompt,prompt);
      assert.equal(result.unsavedTurn.answer,answer);
      assert.equal(result.unsavedTurn.turnRef,ctx.turnRef);
      assert.equal(result.unsavedTurn.reason,code==='ENOSPC'?'disk':'limit');
      assert(!JSON.stringify(result.unsavedTurn).includes('private'));
      for(const [key,value] of Object.entries(proposal))assert.deepEqual(result[key],value);
      assert.equal(calls,1);
      assert.deepEqual(history(directory),[]);
      await assert.rejects(assistant({...ctx,dispatch:async()=>{throw Error('原生任务失败');}},body),/原生任务失败/);
    }finally{fs.renameSync=rename;}
    const ref=randomUUID();
    const ok=await assistant({...ctx,turnRef:ref},{...body,turnRef:'untrusted'});
    assert(!ok.historyUnavailable&&!ok.unsavedTurn);
    assert.equal(history(directory).length,1);
    assert.equal(history(directory)[0].turnRef,ref);
    assert.equal(calls,2);
  }
});
test('历史查询合并运行中的会话快照',async()=>{
  const live=path.join(home,'history-live');
  fs.mkdirSync(live);
  const session=randomUUID();
  remember(live,{composition:'LayeredScene',session,prompt:'旧一轮',status:'paused'});
  const {assistant}=await import('../assistant.mjs');
  const result=await assistant({directory:live,signal:new AbortController().signal,
    liveHistory:()=>[{composition:'LayeredScene',session,prompt:'新一轮',running:true,activity:[{phase:'tool',tool:'video_frames'}]}]},
    {action:'history',id:'LayeredScene',session});
  assert.deepEqual(result.turns.map(item=>item.prompt),['旧一轮','新一轮']);
  assert.equal(result.turns.at(-1).activity[0].tool,'video_frames');
});

test('刷新时只读一次存档，同毫秒的同题任务与跨窗口活动按归属分开显示',async()=>{
  const {assistant}=await import('../assistant.mjs');
  const roots=['Titles','Rhythm'].map(name=>fs.mkdtempSync(path.join(home,name+'-')));
  const editors=roots.map((root,i)=>openChats(root,32450+i)),session=randomUUID();
  const read=fs.readFileSync;
  try{
    for(const [index,id,prompt] of [[0,'Typography','对齐各级标题'],[1,'Beats','标出每段重音']]){
      const directory=roots[index],editor=editors[index],sibling=openChats(directory,32460+index);
      try{
        const track=(api,scope)=>api.track({action:'consult',id,session,prompt,...scope});
        track(editors[1-index],{prompt:'其他工程'});
        track(sibling,{session:randomUUID(),prompt:'其他会话'});
        track(sibling,{id:'Elsewhere',prompt:'其他合成'});
        const finish=track(sibling);
        finish.update({phase:'commentary',text:'reading'});
        const {project}=editor.list().groups.find(g=>g.current);
        const [{at}]=editor.list({project,composition:id,session}).messages;
        remember(directory,{composition:id,session,piEntry:'saved',at,prompt,result:'previous'});
        const file=path.join(directory,'.vidbricks','conversation','history.json');
        let reads=0;
        fs.readFileSync=(src,...args)=>{
          if(src===file)reads++;
          return read(src,...args);
        };
        const load=()=>assistant({directory,signal:new AbortController().signal,liveHistory:editor.liveHistory},
          {action:'history',id,session});
        const result=await load();
        assert.equal(reads,1);
        assert.deepEqual(result.turns.map(t=>[t.prompt,t.at,!!t.running]),[[prompt,at,false],[prompt,at,true]]);
        assert.equal(result.turns[1].activity[0].text,'reading');
        assert.deepEqual(editor.liveHistory(id,undefined),[]);
        fs.writeFileSync(file,'{');
        const damaged=await load();
        assert(damaged.historyUnavailable);
        assert.deepEqual(damaged.turns,[result.turns[1]]);
        finish();
        assert.deepEqual((await load()).turns,[]);
      }finally{fs.readFileSync=read;sibling.close();}
    }
  }finally{editors.forEach(editor=>editor.close());}
});

test('分析中断只恢复同任务的帧回执，切换 brief 不泄露，完成后删除检查点',async()=>{
  const cwd=fs.mkdtempSync(path.join(home,'research-'));
  fs.writeFileSync(path.join(cwd,'.studio.json'),JSON.stringify({files:[{path:'sku.png'}]}));
  const research=path.join(cwd,'.research.json');
  const attempt=(userBrief,invoke)=>nativeTurn({studio:true,prompt:'prompt',cwd,userBrief},directory,'A','research',[],invoke);
  await assert.rejects(attempt('本次',async args=>{
    args.onModelEvent({type:'message_end',message:{role:'assistant',content:[{type:'thinking',thinking:'private'},{type:'text',text:'已核对'}]}});
    args.onModelEvent({type:'tool_execution_end',toolName:'video_pick',result:{
      details:{revision:'v1',asset:'sku.png',frames:[{frame:0,seconds:0}]},content:[{type:'image',data:'secret-bytes'}]}});
    throw Error('upstream 503');
  }),/503/);
  await attempt('无关',async args=>{assert.equal(args.prompt,'prompt');assert.equal(fs.existsSync(research),false);});
  await attempt('本次',async args=>{
    const record=fs.readFileSync(research,'utf8');
    assert.ok(!record.includes('private')&&!record.includes('secret-bytes'));
    assert.deepEqual(JSON.parse(record).sources[0].frames,[0]);
    assert.match(args.prompt,/previous/);
    fs.appendFileSync(args.sessionFile,JSON.stringify(msg(randomUUID(),null,'user','work'))+'\n');
  });
  assert.ok(!fs.readdirSync(path.join(home,'editor-pi')).some(f=>f.endsWith('.study.json')));
});
