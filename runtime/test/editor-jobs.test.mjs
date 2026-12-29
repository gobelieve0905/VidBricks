import test from 'node:test';
import assert from 'node:assert/strict';
import {setImmediate as tick} from 'node:timers/promises';
import {editorJobs} from '../editor-jobs.mjs';
import {aiService,recoverJobs} from '../src/editor/assistant-service.mjs';
import {editionKey} from '../src/editions.mjs';

const request={viewer:'tab',id:'scene',session:'chat',action:'refine',prompt:'保留原句，先出草稿'};
function create(t){
  const jobs=editorJobs();
  t.after(()=>jobs.close());
  return jobs;
}

test('分镜预览唤醒等待请求，同一游标可重读，完成结果只由原窗口释放',async t=>{
  const jobs=create(t),finish=Promise.withResolvers();
  let send,record;
  const {job,turnRef}=jobs.launch({...request,chatImages:['private'],doc:{private:true}},async(signal,report,ctx)=>{
    record=ctx.turnRef;
    send=report;
    return finish.promise;
  });
  const poll=(extra={})=>jobs.poll({job,viewer:'tab',wait:true,...extra});
  assert(jobs.busy);
  const [ticket]=jobs.pending('tab','scene');
  assert.equal(ticket.job,job);
  assert.ok(turnRef&&turnRef!==job&&turnRef!==request.viewer);
  assert.equal(ticket.turnRef,turnRef);
  assert.equal(record,turnRef);
  assert.equal(await jobs.poll({job:turnRef,viewer:request.viewer}),undefined);
  assert.equal(ticket.prompt,request.prompt);
  assert(!('doc' in ticket||'chatImages' in ticket));
  assert.deepEqual(jobs.pending('another','scene'),[]);
  const waiting=poll();
  for(const command of [undefined,'answer','stop','release'])
    await assert.rejects(poll({command,viewer:'other'}),/发起任务的窗口/);
  send({phase:'stagePreview',frame:7});
  send({phase:'stagePreview',frame:31});
  const first=await waiting;
  assert.equal(first.cursor,2);
  assert.deepEqual(first.events,[{index:2,event:{phase:'stagePreview',frame:31}}]);
  assert.deepEqual(await poll(),first);
  const pending=poll({after:2});
  finish.resolve({answer:'已留草稿'});
  assert.equal((await pending).terminal.result.answer,'已留草稿');
  assert(!jobs.busy);
  assert.deepEqual(await poll({command:'release'}),{released:true});
  assert.equal(await poll(),undefined);
});

test('任务结果可无损重读，释放只回确认，不重传图片、工作稿和进度',async t=>{
  const jobs=create(t);
  for(const result of [{answer:'路线示意图',replyImages:[{data:'A'.repeat(200000)}]},
    {next:{captions:Array.from({length:300},(_,i)=>({text:'采访第 '+i+' 句',at:i*200}))}}]){
    const finish=Promise.withResolvers();
    const {job}=jobs.launch(request,async(signal,report)=>{
      report({phase:'stagePreview',src:'local-preview'});
      return finish.promise;
    });
    const poll=(command,viewer=request.viewer)=>jobs.poll({job,viewer,command});
    assert(!(await poll('release')).released);
    assert(jobs.busy);
    finish.resolve(result);
    await tick();
    await assert.rejects(poll('release','other'),/发起任务的窗口/);
    const first=await poll();
    assert.deepEqual(first.terminal.result,result);
    assert.deepEqual(await poll(),first);
    assert.deepEqual(await poll('release'),{released:true});
    assert.equal(await poll(),undefined);
  }
});

test('跨版恢复只续租同一窗口和合成，状态不含提问、原话、结果或图片',async t=>{
  const jobs=create(t),finish=Promise.withResolvers();
  let ask;
  const choice={variant:'cut',size:'vertical',locale:'fr'};
  const {job}=jobs.launch({...request,choice:{...choice,unrelated:'private'}},async(stop,report,p)=>{
    ask=p.confirm({kind:'confirm',detail:'private'});
    return finish.promise;
  });
  const [ticket]=jobs.pending('tab','scene');
  assert.deepEqual(ticket.choice,choice);
  assert.equal(ticket.state,'waiting');
  assert.deepEqual(jobs.pending('tab','scene',[job]),[{job,state:'waiting'}]);
  assert.deepEqual(jobs.pending('another','scene',[job]),[]);
  assert.deepEqual(jobs.pending('tab','other',[job]),[]);
  assert.deepEqual(jobs.pending('tab','scene',[]),[]);
  const {question}=await jobs.poll({job,viewer:'tab'});
  await jobs.poll({job,viewer:'tab',command:'answer',request:question.id,value:false});
  assert.equal(await ask,false);
  assert.deepEqual(jobs.pending('tab','scene',[job]),[{job,state:'running'}]);
  finish.resolve({answer:'private'});
  await tick();
  assert.deepEqual(jobs.pending('tab','scene',[job]),[{job,state:'updated'}]);
  await jobs.poll({job,viewer:'tab',command:'release'});
  assert.deepEqual(jobs.pending('tab','scene',[job]),[]);
});

test('恢复前检查分版，错版不取回问题、不发送请求也不释放旧结果',async t=>{
  const state={version:2,revision:1,dirty:false,choice:{locale:'fr',size:'portrait'}};
  const api=aiService(()=>state,'tab'),actions=[];
  const ticket={job:'active',turnRef:'same-record',...state,draftKey:''};
  t.mock.method(globalThis,'fetch',async(url,{body})=>{
    assert.equal(url,'/ai-job');
    actions.push(JSON.parse(body).command);
    return Response.json({events:[],cursor:0,terminal:{result:'ready'}});
  });
  for(const choice of [{},{locale:'fr'},{variant:'short',size:'portrait',locale:'fr'}]){
    await assert.rejects(api({},t.signal,()=>{},{...ticket,choice}),/版本|edition/);
    assert.deepEqual(actions,[]);
  }
  let connected;
  const response=await api({},t.signal,()=>{},{...ticket,choice:{size:'portrait',locale:'fr'}},{bindTurn:ref=>connected=ref});
  assert.equal(response,'ready');
  assert.equal(connected,ticket.turnRef);
  assert.deepEqual(actions,[undefined,'release']);
});

test('后台分版在短暂断线和原租期过后仍可取回，接手后停止续租且不重发原话',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const jobs=create(t),finish=Promise.withResolvers(),calls=[];
  const choice={variant:'intro',size:'square'};
  const {job}=jobs.launch({...request,choice},()=>finish.promise);
  const other=jobs.launch({...request,session:'other'},()=>Promise.resolve('earlier'));
  const parked=recoverJobs('tab','scene',()=>{});
  t.mock.method(globalThis,'fetch',async(url,{body})=>{
    const payload=JSON.parse(body);
    assert.equal(url,'/ai-job');
    assert.equal(payload.command,'pending');
    assert.ok(!('prompt' in payload));
    calls.push(payload.hold);
    if(calls.length===3)throw Error('offline');
    return Response.json({pending:jobs.pending(payload.viewer,payload.id,payload.hold)});
  });
  await parked.discover();
  const [active]=parked.rows(editionKey({}));
  assert.equal(active.job,other.job);
  parked.take(active);
  for(let i=0;i<15;i++){t.mock.timers.tick(15000);await tick();}
  assert.ok(calls.length>3);
  assert.ok(calls.slice(1).every(keys=>keys.length===1&&keys[0]===job));
  assert.equal(jobs.pending('tab','scene').length,1);
  finish.resolve('ready');
  await tick();
  t.mock.timers.tick(15000);await tick();
  const [ticket]=parked.rows(editionKey(choice));
  assert.equal(ticket.state,'updated');
  parked.take(ticket);
  assert.deepEqual([...parked.values()],[]);
  const count=calls.length;
  t.mock.timers.tick(30000);await tick();
  assert.equal(calls.length,count);
  assert.equal((await jobs.poll({job,viewer:'tab'})).terminal.result,'ready');
});

test('外部会话撤回交接后不采纳过期回复，下一项配音确认可独立拒绝',async t=>{
  const jobs=create(t),tool=new AbortController(),finish=Promise.withResolvers();
  let prompts;
  const {job}=jobs.launch(request,async(signal,report,p)=>{prompts=p;return finish.promise;});
  const poll=(extra={})=>jobs.poll({job,viewer:'tab',wait:true,...extra});
  const start=poll();
  const handoff=prompts.handoff('读取工程',[{data:'original'}],tool.signal);
  const {question}=await start;
  assert.equal(question.images[0].data,'original');
  const idle=poll({seenQuestion:question.id});
  const rejected=assert.rejects(handoff,{name:'AbortError'});
  tool.abort();
  await rejected;
  assert.equal((await idle).question,undefined);
  const next=poll();
  const approval=prompts.confirm({kind:'confirm',detail:'是否使用原声？'});
  const current=(await next).question;
  assert.notEqual(current.id,question.id);
  const stale=await poll({command:'answer',request:question.id,value:'ok',seenQuestion:current.id});
  assert.deepEqual(stale.question,{id:current.id});
  await poll({command:'answer',request:current.id,value:false});
  assert.equal(await approval,false);
  finish.resolve({});
});

test('等待中的页面断开只释放连接，多会话仍可读取、停止和关闭',async t=>{
  const jobs=create(t),signals=[];
  const tasks=Array.from({length:4},(_,i)=>{
    const {job}=jobs.launch({...request,session:String(i)},async(signal,report,p)=>{
      signals.push(signal);
      await p.confirm({kind:'text',title:'画幅'});
    });
    return {job,viewer:'tab'};
  });
  const seen=await Promise.all(tasks.map(task=>jobs.poll(task)));
  const wait=tasks.map((task,i)=>({...task,seenQuestion:seen[i].question.id,wait:true}));
  const connection=new AbortController();
  const pending=wait.slice(0,3).map((body,i)=>jobs.poll(body,i===0?connection.signal:undefined));
  const immediate=await jobs.poll(wait[3]);
  assert(!immediate.watch);
  assert.deepEqual(immediate.question,{id:wait[3].seenQuestion});
  connection.abort();
  await pending[0];
  assert(!signals[0].aborted);
  const last=jobs.poll(wait[3]);
  await jobs.poll({...tasks[3],command:'stop'});
  assert.equal((await last).watch,true);
  assert(signals[3].aborted);
  assert.equal(jobs.pending('tab','scene').length,3);
  jobs.close();
  await Promise.all(pending);
  await tick();
  assert(signals.every(s=>s.aborted));
  assert(!jobs.busy);
  assert.deepEqual(jobs.pending('tab','scene'),[]);
});

test('编辑器在等待时立即递交答案，回复与进度同时到达也只启动一个任务',async t=>{
  const jobs=create(t),answer=Promise.withResolvers(),seen=Promise.withResolvers();
  const calls=[],events=[];
  let send;
  t.mock.method(globalThis,'fetch',async(url,{body,signal})=>{
    const payload=JSON.parse(body);
    calls.push(payload);
    if(url==='/ai')return Response.json(jobs.launch(payload,async(stop,report,p)=>{
      send=report;
      const value=await p.confirm({kind:'text',title:'署名'});
      return {value};
    }));
    assert.equal(url,'/ai-job');
    const pending=jobs.poll(payload,signal);
    if(!payload.command&&payload.seenQuestion)seen.resolve();
    const result=await pending;
    signal.throwIfAborted();
    return Response.json(result);
  });
  const api=aiService(()=>({dirty:false}),'tab');
  const done=api(request,t.signal,event=>events.push(event),undefined,{interaction:()=>answer.promise});
  await seen.promise;
  answer.resolve('溪流 🌱');
  send({phase:'tool',tool:'read'});
  assert.deepEqual(await done,{value:'溪流 🌱'});
  assert.equal(calls.filter(p=>p.action).length,1);
  assert.equal(calls.filter(p=>p.command==='answer').length,1);
  assert(calls.some(p=>p.seenQuestion&&p.wait));
  assert.deepEqual(events,[{phase:'tool',tool:'read'}]);
});

test('停止会中断长等待，断线恢复不重发指令，旧版服务也可处理确认',async t=>{
  const started=Promise.withResolvers(),stop=new AbortController(),calls=[];
  const api=aiService(()=>({version:'v1',revision:1,dirty:false}),'tab');
  const ticket={job:'active',version:'v1',revision:1,draftKey:''};
  t.mock.method(globalThis,'fetch',async(url,{signal,body})=>{
    const {command,job,request,value}=JSON.parse(body);
    calls.push({url,command});
    assert.equal(job,'active');
    if(command==='stop'||command==='release')return Response.json({});
    if(!stop.signal.aborted){
      started.resolve();
      await new Promise(resolve=>signal.addEventListener('abort',resolve,{once:true}));
      signal.throwIfAborted();
    }
    if(command==='answer'){
      assert.equal(request,'id');
      assert.equal(value,false);
      return Response.json({events:[],cursor:0,terminal:{result:'declined'}});
    }
    return Response.json({events:[],cursor:0,question:{id:'id',kind:'confirm'}});
  });
  const current=api({},stop.signal,()=>{},ticket);
  await started.promise;
  stop.abort();
  await assert.rejects(current,{name:'AbortError'});
  assert.equal(calls.at(-1).command,'stop');
  assert.equal(await api({},t.signal,()=>{},ticket,{interaction:()=>false}),'declined');
  assert(calls.every(call=>call.url==='/ai-job'));
  assert.equal(calls.filter(call=>call.command==='answer').length,1);
});
