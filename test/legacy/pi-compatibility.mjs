import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {once} from 'node:events';
import {setTimeout as delay} from 'node:timers/promises';
import {test} from 'node:test';

const listen = async server => {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return server.address().port;
};
const client=process.env.VIDBRICKS_TEST_PI;
if(!client||!path.isAbsolute(client))throw Error('兼容性测试须提供 VIDBRICKS_TEST_PI 绝对路径，仅供隔离的固定响应服务使用');
test('Pi 制作和只读复核通过本机固定响应实际选帧并回传像素', {timeout:60000}, async t=>{
  const {requestPiText}=await import('./pi.mjs');
  const {fixture}=await import('../../runtime/test/creation-case.mjs');
  const {observe}=await import('../../src/agent-observe.mjs');
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'vb-observe-pi-'));
  const cwd=path.join(root,'project'),agent=path.join(root,'pi');
  const {id,settings,media}=fixture(cwd);
  await fs.writeFile(path.join(cwd,'.studio.json'),JSON.stringify({id,settings,files:media}));
  const old=process.env.PI_CODING_AGENT_DIR;
  const calls=[];
  const server=http.createServer(async(req,res)=>{
    let data='';
    for await(const chunk of req)data+=chunk;
    const {messages,tools}=JSON.parse(data);
    calls.push({tools:tools.map(t=>t.function.name),image:JSON.stringify(messages).includes('data:image/png;base64,')});
    const select=messages.at(-1).role==='user'&&messages.every(m=>m.role!=='tool');
    const delta=select?{tool_calls:[{index:0,id:'call_read',type:'function',function:{name:'video_frames',
      arguments:JSON.stringify({frames:[37],maxEdge:160})}}]}:{content:'完成'};
    res.writeHead(200,{'Content-Type':'text/event-stream'});
    for(const [part,finish] of [[{role:'assistant'},null],[delta,null],[{},select?'tool_calls':'stop']])
      res.write('data: '+JSON.stringify({id:'demo',object:'chat.completion.chunk',model:'offline',choices:[{index:0,delta:part,finish_reason:finish}]})+'\n\n');
    res.end('data: [DONE]\n\n');
  });
  t.after(async()=>{
    if(old==null)delete process.env.PI_CODING_AGENT_DIR;else process.env.PI_CODING_AGENT_DIR=old;
    server.closeAllConnections();server.close();
    await fs.rm(root,{recursive:true,force:true,maxRetries:3});
  });
  const port=await listen(server);
  await fs.mkdir(agent);
  await fs.writeFile(path.join(agent,'models.json'),JSON.stringify({providers:{fixture:{
    baseUrl:'http://127.0.0.1:'+port+'/v1',api:'openai-completions',apiKey:'local-only',
    models:[{id:'offline',name:'Offline',input:['text','image']}]
  }}}));
  await fs.writeFile(path.join(agent,'settings.json'),JSON.stringify({defaultProvider:'fixture',defaultModel:'offline',defaultThinkingLevel:'off'}));
  process.env.PI_CODING_AGENT_DIR=agent;
  for(const audit of [false,true]){
    const events=[];
    await requestPiText({executable:client,cwd,model:'fixture/offline',prompt:'查看第 37 帧',studio:!audit,audit,
      observe:audit?(name,args,signal)=>observe(cwd,name,args,signal):undefined,
      signal:AbortSignal.timeout(25000),onModelEvent:e=>{if(e.type==='tool_execution_end')events.push(e);}});
    assert.equal(events.length,1);
    assert(!events[0].isError,events[0].result.content[0].text);
    assert.equal(events[0].result.details.frames[0].frame,37);
    const {tools}=calls.at(-1);
    assert(calls.at(-1).image);
    if(audit)assert.deepEqual(tools.sort(),['video_audio','video_frames','video_pick']);
    else for(const name of ['video_compute','video_patch','video_append','video_frames','video_audio','video_guide'])assert(tools.includes(name),name);
  }
});

test('Pi Responses 实际序列化、空字段、冲突恢复、只读复核、自主脚本和同因止损',{timeout:120000},async t=>{
  const {requestPiText}=await import('./pi.mjs');
  const {fixture}=await import('../../runtime/test/creation-case.mjs');
  const {observe}=await import('../../src/agent-observe.mjs');
  const q=await fs.mkdtemp(path.join(os.tmpdir(),'vb-responses-')),agent=path.join(q,'pi'),cwd=path.join(q,'project');
  // Give this real Pi process only the fixture's account and loopback endpoint.
  // Reject outgoing connections even if the CLI chooses an unexpected model.
  const env={PI_CODING_AGENT_DIR:agent,PI_CODING_AGENT_SESSION_DIR:path.join(q,'sessions'),
    VIDBRICKS_HOME:path.join(q,'home'),VIDBRICKS_AUDIT:q,NO_PROXY:'127.0.0.1,::1,localhost',
    NODE_OPTIONS:'--import='+new URL('../../scripts/desktop/offline.mjs',import.meta.url).href};
  const old=Object.entries(env).map(([key])=>[key,process.env[key]]);
  t.after(async()=>{
    for(const [key,value] of old)if(value===undefined)delete process.env[key];else process.env[key]=value;
    await fs.rm(q,{recursive:true,force:true,maxRetries:3});
  });
  await fs.mkdir(agent);
  Object.assign(process.env,env);
  const json=(f,data)=>fs.writeFile(path.join(f),JSON.stringify(data));
  const {id,settings,media}=fixture(cwd);
  await json(path.join(cwd,'.studio.json'),{id,settings,files:media});
  await json(path.join(cwd,'.task.json'),{brief:'fixture-only-task',images:1});
  await json(path.join(cwd,'.ref-1.json'),{type:'image',mimeType:'image/png',data:'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='});
  const {samples}=JSON.parse(await fs.readFile(new URL('../../runtime/test/fixtures/agent-incident.json',import.meta.url)));
  const conflicts=samples.map(x=>['video_frames',x.arguments]);
  const pick=['video_pick',{source:'gel-0.svg',frames:[0]}];
  const server=http.createServer();
  server.listen(0,'127.0.0.1');await once(server,'listening');
  let number,tools,afterImage,cases,lastInput;
  server.on('request',async(req,res)=>{
   let body='';for await(const data of req)body+=data;
   const request=JSON.parse(body);assert.equal(req.url,'/v1/responses');assert.equal(request.model,'offline');
   if(!number)tools=request.tools;
   lastInput=JSON.stringify(request.input);
   afterImage ||= lastInput.includes('data:image/png;base64,');
   const action=cases[number++];
   const item=action?{type:'function_call',name:action[0],call_id:'call_'+number,arguments:JSON.stringify(action[1]),id:'fc_'+number,status:'completed'}:{type:'message',id:'msg_1',role:'assistant',status:'completed',content:[{type:'output_text',text:'finished',annotations:[]}]};
   res.writeHead(200,{'Content-Type':'text/event-stream'});
   const send=(type,props)=>res.write('event: '+type+'\ndata: '+JSON.stringify({type,...props})+'\n\n');
   const base={id:'resp_'+number,object:'response',model:'offline',created_at:Math.floor(Date.now()/1000),output:[],status:'in_progress'};
   send('response.created',{response:base});
   send('response.output_item.added',{output_index:0,item:{...item,status:'in_progress',...(action?{arguments:''}:{content:[]})}});
   if(action)send('response.function_call_arguments.delta',{output_index:0,item_id:item.id,delta:item.arguments});
   else {send('response.content_part.added',{item_id:item.id,output_index:0,content_index:0,part:{type:'output_text',text:'',annotations:[]}});send('response.output_text.delta',{output_index:0,item_id:item.id,content_index:0,delta:'finished'});}
   send('response.output_item.done',{output_index:0,item});
   send('response.completed',{response:{...base,status:'completed',output:[item],usage:{input_tokens:10,output_tokens:10,total_tokens:20}}});res.end();
  });
  t.after(()=>{server.closeAllConnections();server.close();});
  const legacy=[conflicts[0],conflicts[3],pick,['video_frames',{asset:'gel-0.svg',frames:[0],seconds:null,from:null,to:null}],
    ['video_task',{section:'layers',image:1}],['video_task',{section:'task',image:1}],['video_image',{image:1}]];
  const alternating=[conflicts[0],conflicts[3],conflicts[0],conflicts[3]];
  const same=Array(3).fill(conflicts[0]);
  const create=['video_compute',{mode:'replace',expression:`
    const objects=[];
    for(let i=0;i<2;i++){
      objects.push({id:"tile-"+i,kind:"rectangle",size:[120,160],pivot:[120+i*160,140],props:{tint:"#ff4466",radius:10}});
    }
    return {objects};
  `}];
  const patch=['video_compute',{mode:'patch',expression:`
    const patches=[];
    for(const {id} of scene.objects)patches.push({id,changes:{props:{tint:"#3399ff"}}});
    return {patches};
  `}];
  // Replay all six distinct failed selections, then interrupt a streak of
  // three identical failures with an actual frame read and try three more.
  const work=[
    ['video_list',{directory:''}],
    ['video_workspace',{action:'status'}],
    ['video_run',{language:'javascript',source:`
      const current=JSON.parse(await vb.readText('project/scene.json'));
      const scene={id:'LayeredScene',objects:current.objects};
      await vb.writeText('work/scene.json',JSON.stringify({compositions:[scene]}));`}],
    ['video_stage_file',{path:'work/scene.json',target:'scene.json'}]
  ];
  const authorCases=[...conflicts,...same,pick,...same,create,...work,['video_frames',{frames:[37,82]}],patch,['video_frames',{frames:[37,62]}]];
  const plans={default:legacy,explicit:legacy,audit:[pick],stall:alternating,author:authorCases,authorStall:Array(4).fill(conflicts[0])};
  for(const [mode,plan] of Object.entries(plans)){
    const audit=mode==='audit',explicit=mode==='explicit',author=mode.startsWith('author'),stall=mode==='stall'||mode==='authorStall';
    cases=plan;
    number=0;tools=undefined;afterImage=false;
    const provider={baseUrl:'http://127.0.0.1:'+server.address().port+'/v1',api:'openai-responses',apiKey:'loopback-only',models:[{id:'offline',name:'Local simulated data',input:['text','image']}],...(explicit?{compat:{supportsStrictMode:true}}:{})};
    await json(path.join(q,'pi/models.json'),{providers:{fixture:provider}});
    await json(path.join(q,'pi/settings.json'),{defaultProvider:'fixture',defaultModel:'offline',defaultThinkingLevel:'off'});

    const events=[],progress=[],inputs=[];
    const run=requestPiText({executable:client,cwd,model:'fixture/offline',prompt:'fixture',studio:!audit,audit,author,
      observe:audit?(name,args,signal)=>observe(cwd,name,args,signal):undefined,signal:AbortSignal.timeout(author?45000:20000),
      report:e=>progress.push(e.text),onModelEvent:e=>{if(e.type==='tool_execution_end')events.push(e);if(e.type==='provider_input')inputs.push(e);}});
    if(stall)await assert.rejects(run,/暂停同因重试/);
    else await run;
    assert.equal(events.length,cases.length);
    for(const t of tools.filter(t=>t.name.startsWith('video_')))assert.equal(t.strict,false,t.name);
    const schema=tools.find(t=>t.name==='video_pick').parameters;
    assert.deepEqual(Object.keys(schema.properties).sort(),['frames','source']);
    assert.deepEqual(schema.required.sort(),['frames','source']);
    if(stall){
      assert.equal(number,4);
      assert(progress.some(s=>s?.includes('重复 4 次')));
      continue;
    }
    assert(afterImage);
    assert.equal(inputs.length,number);assert.ok(inputs.some(e=>e.images>0&&e.bytes>0));
    if(audit){assert.deepEqual(events[0].result.details.frames.map(f=>f.frame),[0]);continue;}
    if(author){
      assert.equal(number,cases.length+1);
      for(const [i,e] of events.entries()){
        if(cases[i][0]==='video_frames'&&cases[i][1].seconds){
          assert(e.isError);
          assert.match(e.result.content[0].text,/FRAME_SELECTOR_CONFLICT/);
        }else assert(!e.isError,e.result.content[0].text);
      }
      assert.equal(events[conflicts.length+same.length].result.details.asset,'gel-0.svg');
      const [before,after]=[events.at(-3).result,events.at(-1).result];
      assert.deepEqual(before.details.frames.map(f=>f.frame),[37,82]);
      assert.deepEqual(after.details.frames.map(f=>f.frame),[37,62]);
      assert.notEqual(before.details.revision,after.details.revision);
      assert.notEqual(before.content[1].data,after.content[1].data);
      const images=after.content.filter(block=>block.type==='image');
      assert.equal(images.length,2);
      for(const image of images)assert(lastInput.includes(image.data));
      continue;
    }
    for(const e of events.slice(0,2))assert.match(e.result.content[0].text,/FRAME_SELECTOR_CONFLICT.*video_pick/);
    for(const e of events.slice(2))assert(!e.isError,e.result.content[0].text);
    for(const e of events.slice(2,4))assert.equal(e.result.content[1].type,'image');
    assert.equal(events[4].result.content[0].text,'[]');
    assert.match(events[5].result.content[0].text,/fixture-only-task/);
    assert.equal(events[6].result.content[0].type,'image');
  }
});
