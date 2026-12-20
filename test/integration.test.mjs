import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {once} from 'node:events';
import {fileURLToPath} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';
import {test} from 'node:test';
import {formatModel, sessionModel} from '../src/models.mjs';

const daemonPath = fileURLToPath(new URL('../src/daemon.mjs', import.meta.url));
const listen = async server => {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return server.address().port;
};
async function until(fn, timeout = 30_000) {
  const end = Date.now() + timeout;
  do {
    const value = await fn();
    if (value) return value;
    await delay(50);
  } while (Date.now() < end);
  throw Error('Timed out waiting for fixture state');
}

test('Pi stages edits in two projects, resumes history, and detects source conflicts', {timeout: 120_000}, async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'vidbricks-test-'));
  const state = path.join(root, 'state');
  const agentDir = path.join(root, 'pi');
  let overlap = 0;
  let peak = 0;
  const requests = [];
  const provider = http.createServer(async (req, res) => {
    try {
      let text = '';
      for await (const chunk of req) text += chunk;
      const body = JSON.parse(text);
      requests.push(body);
      const user = body.messages.filter(message => message.role === 'user').at(-1);
      const latest = body.messages.at(-1);
      const instruction = typeof user.content === 'string' ? user.content : user.content.map(part => part.text ?? '').join('\n');
      const edit = latest.role === 'user' && /change-(alpha|beta)/.test(instruction);
      if (edit) {
        overlap++;
        peak = Math.max(peak, overlap);
        // Synchronize on both requests instead of guessing startup time on
        // a cold Windows VM. A truly serialized backend still fails this test.
        await until(()=>peak===2,12_000);
        overlap--;
      }
      const label = instruction.includes('change-alpha') ? 'Alpha' : 'Beta';
      if (edit) assert.ok(body.tools?.some(tool => tool.function?.name === 'project_replace'));
      const delta = edit ? {tool_calls: [{index: 0, id: `call_${label}`, type: 'function', function: {name: 'project_replace', arguments: JSON.stringify({path: 'title.txt', before: 'Original', after: label})}}]} : {content: '已准备修改。'};
      if (instruction.includes('structured-title')) {
        delta.content = JSON.stringify({operations:[{op:'text',id:'title',value:'AI Title'},{op:'move',id:'title',value:[20,0]}]});
      }
      res.writeHead(200, {'Content-Type': 'text/event-stream'});
      for (const [part, finish] of [[{role: 'assistant'}, null], [delta, null], [{}, edit ? 'tool_calls' : 'stop']]) {
        res.write('data: ' + JSON.stringify({id: 'demo', object: 'chat.completion.chunk', created: 1, model: 'test-model', choices: [{index: 0, delta: part, finish_reason: finish}]}) + '\n\n');
      }
      res.end('data: [DONE]\n\n');
    } catch { res.writeHead(500).end(); }
  });
  const providerPort = await listen(provider);
  const reserve = http.createServer();
  const port = await listen(reserve);
  await new Promise(resolve => reserve.close(resolve));
  let daemon;
  t.after(async () => {
    if(daemon&&daemon.exitCode===null&&daemon.signalCode===null){
      const stopped=once(daemon,'exit');
      daemon.kill();
      await stopped;
    }
    provider.closeAllConnections();
    provider.close();
    await fs.rm(root, {force: true, recursive: true, maxRetries: 3});
  });
  await fs.mkdir(agentDir);
  await fs.writeFile(path.join(agentDir, 'models.json'), JSON.stringify({providers: {fixture: {baseUrl: `http://127.0.0.1:${providerPort}/v1`, api: 'openai-completions', apiKey: 'fixture', models: [{id: 'test-model'}, {id: 'test-alternate', name: 'Alternate'}]}}}));
  await fs.writeFile(path.join(agentDir, 'settings.json'), JSON.stringify({defaultProvider: 'fixture', defaultModel: 'test-model', defaultThinkingLevel: 'off'}));
  const dirs = ['A', 'B'].map(name => path.join(root, name));
  for (const dir of dirs) { await fs.mkdir(dir); await fs.writeFile(path.join(dir, 'title.txt'), 'Original'); }
  async function start() {
    daemon = spawn(process.execPath, [daemonPath], {env: {...process.env, VIDBRICKS_HOME: state, VIDBRICKS_PORT: String(port), PI_CODING_AGENT_DIR: agentDir}, stdio: ['ignore', 'ignore', 'inherit']});
    return until(async () => {
      try {
        const info = JSON.parse(await fs.readFile(path.join(state, 'daemon.json'), 'utf8'));
        return info.pid === daemon.pid && info.token;
      } catch (error) { if (error.code !== 'ENOENT') throw error; }
    });
  }
  async function post(token, route, body = {}, origin) {
    const response = await fetch(`http://127.0.0.1:${port}${route}`, {method: 'POST', headers: {Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...(origin ? {Origin: origin} : {})}, body: JSON.stringify(body)});
    const value = await response.json();
    if (!response.ok) throw Error(value.error);
    return value;
  }
  async function bind(admin, index) {
    const studioPort = 8910 + index;
    const origin = `http://localhost:${studioPort}`;
    const registration = await post(admin, '/admin/register', {root: dirs[index], args: [], port: studioPort, executable: process.env.VIDBRICKS_PI || 'pi'});
    const token = new URLSearchParams(new URL(registration.url).hash.slice(1)).get('vidbricks');
    await post(admin, '/admin/ready', {token});
    return (route, body) => post(token, route, body, origin);
  }
  let admin = await start();
  let a = await bind(admin, 0), b = await bind(admin, 1);
  const aID = (await a('/state', {})).current;
  const bID = (await b('/state', {})).current;
  assert.equal((await a('/models')).selected.id, 'test-model');
  const context = {composition: 'Ad', frame: 8, target: {id: 'title', name: 'Title'}};
  await t.test('structured suggestion uses the live draft without writing source or opening a chat',async()=>{
    const spec={positionVersion:1,contentVersion:1,compositions:[{id:'Ad',objects:[{id:'title',name:'Title',content:{text:'Original'}}]}]};
    await fs.writeFile(path.join(dirs[0],'vidbricks-project.json'),JSON.stringify(spec));
    await fs.writeFile(path.join(dirs[0],'vidbricks-refine.json'),JSON.stringify({positions:{},landings:{}}));
    const initial=await a('/refine/read');
    assert.equal(initial.catalog[0].objects[0].id,'title');
    const body={instruction:'structured-title',composition:'Ad',target:'title',revision:initial.revision,
      values:{positions:{title:[7,2]},landings:{},content:{title:{text:'Manual Title'}}}};
    const proposal=await a('/refine/suggest',body);
    assert.match(JSON.stringify(requests.at(-1).messages),/Manual Title/);
    assert.ok(!requests.at(-1).tools?.length);
    assert.deepEqual(proposal.values.positions.title,[27,2]);
    assert.equal(proposal.values.content.title.text,'AI Title');
    assert.equal(proposal.changes.length,2);
    assert.deepEqual(await a('/refine/read'),initial);
    assert.equal((await a('/state')).history.length,0);
    await a('/refine/save',{revision:initial.revision,values:proposal.values});
    await assert.rejects(a('/refine/suggest',body),/已变化/);
    await assert.rejects(a('/refine/suggest',{...body,composition:'Missing'}),/工程清单/);
  });
  const [first, second] = await Promise.all([
    a('/submit', {instruction: 'change-alpha', context}), b('/submit', {instruction: 'change-beta', context}),
  ]);
  async function settled(browser, job, id) {
    return until(async () => {
      const state = await browser('/state', id ? {project: id} : {});
      const turn = state.history.flatMap(session => session.turns).find(turn => turn.id === job);
      return turn && !['queued', 'running', 'stopping'].includes(turn.status) && turn;
    });
  }
  const [alpha, beta] = await Promise.all([settled(a, first.jobId), settled(a, second.jobId, bID)]);
  assert.equal(alpha.status, 'review', alpha.error);
  assert.equal(beta.status, 'review', beta.error);
  assert.equal(alpha.resolvedModel?.id, 'test-model');
  assert.equal(beta.resolvedModel?.id, 'test-model');
  assert.equal(peak, 2);
  assert.equal(alpha.context.target.id, 'title');
  assert.equal(await fs.readFile(path.join(dirs[0], 'title.txt'), 'utf8'), 'Original');
  assert.equal((await a('/proposal', {project: bID, job: second.jobId}))[0].after, 'Beta');
  await assert.rejects(a('/apply', {project: bID, job: second.jobId}), /原项目/);
  await a('/apply', {job: first.jobId});
  await fs.writeFile(path.join(dirs[1], 'title.txt'), 'Manual edit');
  await assert.rejects(b('/apply', {job: second.jobId}), /文件已变化/);
  assert.equal(await fs.readFile(path.join(dirs[0], 'title.txt'), 'utf8'), 'Alpha');
  const closed = once(daemon, 'exit');
  await post(admin, '/admin/stop');
  await closed;
  admin = await start();
  a = await bind(admin, 0);
  b = await bind(admin, 1);
  assert.equal((await a('/state', {project: bID})).history[0].id, second.sessionId);
  const detail = await a('/open', {project: bID, composition: 'Ad', session: second.sessionId});
  assert.equal(new URL(detail.url).port, '8911');
  assert.equal(new URLSearchParams(new URL(detail.url).hash.slice(1)).get('session'), second.sessionId);
  const continued = await a('/submit', {sessionId: first.sessionId, instruction: 'follow-up', model: {provider: 'fixture', id: 'test-alternate'}});
  const switched = await settled(a, continued.jobId);
  assert.equal(switched.status, 'done', switched.error);
  assert.equal(switched.requestedModel?.id, 'test-alternate');
  assert.equal(formatModel(switched.resolvedModel), 'Alternate · fixture');
  assert.equal(requests.at(-1).model, 'test-alternate');
  assert.ok(requests.at(-1).messages.filter(message => message.role === 'user').length >= 2);
  const followUp = await a('/submit', {sessionId: first.sessionId, instruction: 'inherit session model'});
  assert.equal((await settled(a, followUp.jobId)).resolvedModel?.id, 'test-alternate');
  assert.equal(sessionModel((await a('/state', {})).history[0])?.id, 'test-alternate');
  await a('/apply', {job: first.jobId, reverse: true});
  assert.equal(await fs.readFile(path.join(dirs[0], 'title.txt'), 'utf8'), 'Original');
  assert.equal((await b('/state', {project: aID})).history[0].turns.length, 3);
});

test('the session model reflects the latest confirmed turn, not a pending override', () => {
  const earlier = {id: 'legacy', provider: 'fixture'};
  const actual = {id: 'confirmed', provider: 'fixture'};
  const requested = {id: 'queued', provider: 'fixture'};
  assert.equal(sessionModel({turns: [{model: earlier}]}), earlier);
  assert.equal(sessionModel({turns: [{model: earlier}, {resolvedModel: actual}, {requestedModel: requested, status: 'queued'}]}), actual);
  assert.equal(sessionModel({turns: [{requestedModel: requested, status: 'failed'}]}), undefined);
});

test('Pi 制作和只读复核通过本机固定响应实际选帧并回传像素', {timeout:60000}, async t=>{
  const {requestPiText}=await import('../src/pi.mjs');
  const {fixture}=await import('../runtime/test/creation-case.mjs');
  const {observe}=await import('../src/agent-observe.mjs');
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
    await requestPiText({executable:process.env.VIDBRICKS_PI||'pi',cwd,model:'fixture/offline',prompt:'查看第 37 帧',studio:!audit,audit,
      observe:audit?(name,args,signal)=>observe(cwd,name,args,signal):undefined,
      signal:AbortSignal.timeout(25000),onModelEvent:e=>{if(e.type==='tool_execution_end')events.push(e);}});
    assert.equal(events.length,1);
    assert(!events[0].isError,events[0].result.content[0].text);
    assert.equal(events[0].result.details.frames[0].frame,37);
    const {tools}=calls.at(-1);
    assert(calls.at(-1).image);
    if(audit)assert.deepEqual(tools.sort(),['video_audio','video_frames']);
    else for(const name of ['video_compute','video_patch','video_append','video_frames','video_audio','video_guide'])assert(tools.includes(name),name);
  }
});
