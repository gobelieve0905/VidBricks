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
import {formatModel, sessionModel} from './legacy/models.mjs';
import {loopbackTest} from './loopback.mjs';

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

loopbackTest('Native peer stages edits in two projects, resumes history, and detects source conflicts', {timeout: 120_000}, async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'vidbricks-test-'));
  const state = path.join(root, 'state');
  const agentDir = path.join(root, 'offline');
  const peer=fileURLToPath(new URL('./native-project-peer.mjs',import.meta.url));
  const latest=async()=>JSON.parse((await fs.readFile(path.join(agentDir,'requests.jsonl'),'utf8')).trim().split('\n').at(-1));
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
    await fs.rm(root, {force: true, recursive: true, maxRetries: 3});
  });
  await fs.mkdir(agentDir);
  const dirs = ['A', 'B'].map(name => path.join(root, name));
  for (const dir of dirs) { await fs.mkdir(dir); await fs.writeFile(path.join(dir, 'title.txt'), 'Original'); }
  async function start() {
    daemon = spawn(process.execPath, [daemonPath], {env: {...process.env, HOME:root,USERPROFILE:root,VIDBRICKS_HOME: state, VIDBRICKS_AGENT:'pi', VIDBRICKS_PORT: String(port),
      VB_TEST_PEER:agentDir,VIDBRICKS_PI:peer}, stdio: ['ignore', 'ignore', 'inherit']});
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
    const registration = await post(admin, '/admin/register', {root: dirs[index], args: [], port: studioPort, executable:peer});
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
    assert.match(JSON.stringify((await latest()).messages),/Manual Title/);
    assert(!(await latest()).flags.some(flag=>['--tools','--extension','--skill'].includes(flag)));
    assert.deepEqual(proposal.values.positions.title,[27,2]);
    assert.equal(proposal.values.content.title.text,'AI Title');
    assert.equal(proposal.changes.length,2);
    assert.deepEqual(await a('/refine/read'),initial);
    assert.equal((await a('/state')).history.length,0);
    await a('/refine/save',{revision:initial.revision,values:proposal.values});
    await assert.rejects(a('/refine/suggest',body),/已变化/);
    await assert.rejects(a('/refine/suggest',{...body,composition:'Missing'}),/工程清单/);
  });
  await t.test('仅发起窗口可以回答当前任务的确认请求，拒绝过期回复',async()=>{
    const task=await a('/submit',{instruction:'approval-test',interactive:true});
    const {job,question}=await until(async()=>(await a('/state')).questions[0]);
    assert.equal(job,task.jobId);
    assert.equal(question.kind,'confirm');
    const reply={job,request:question.id,value:true};
    assert.deepEqual((await b('/state')).questions,[]);
    await assert.rejects(b('/answer',reply),/失效/);
    await assert.rejects(a('/answer',{...reply,value:'yes'}),/无效/);
    await a('/answer',reply);
    await assert.rejects(a('/answer',reply),/失效/);
    const turn=await settled(a,job);
    assert.equal(turn.status,'done',turn.error);
    assert.equal(turn.answer,'approved');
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
  for(const label of ['Alpha','Beta'])assert.equal(await fs.readFile(path.join(agentDir,label),'utf8'),'running');
  assert.equal(alpha.context.target.id, 'title');
  assert.equal(await fs.readFile(path.join(dirs[0], 'title.txt'), 'utf8'), 'Original');
  assert.equal((await a('/proposal', {project: bID, job: second.jobId}))[0].after, 'Beta');
  await assert.rejects(a('/apply', {project: bID, job: second.jobId}), /原项目/);
  await a('/apply', {job: first.jobId});
  await fs.writeFile(path.join(dirs[1], 'title.txt'), 'Manual edit');
  await assert.rejects(b('/apply', {job: second.jobId}), /文件已变化|File changed/);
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
  assert.equal((await latest()).model, 'test-alternate');
  assert.ok((await latest()).messages.filter(message => message.role === 'user').length >= 2);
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
