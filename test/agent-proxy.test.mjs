import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {test} from 'node:test';
import {taskChannel} from '../src/agent-channel.mjs';
import {exchange} from '../src/agent-tool.mjs';
import {videoGuide} from '../src/video-guide.mjs';
import {createAgentDraft,referencePacket,referencePrompt} from '../src/agent-draft.mjs';
import {mentionPacket} from '../runtime/agent-turn.mjs';
import {readJson} from '../src/files.mjs';
import {readRefinement} from '../src/refine-store.mjs';

test('原生任务通道在工程内提供同一份 Skill、上下文和工具目录', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vidbricks-agent-proxy-'));
  const link = await taskChannel({
    root,
    entry: {protocol: 'codex', command: process.execPath},
    catalog: {profile:{description:'Read profile'},video_task: {description: 'Read task', inputSchema: {type: 'object'}}},
    context: {composition: 'demo',canvas: {width: 1080,height: 1920},revision: 'r1'},
    skill: videoGuide('skill'),
    execute: async () => ({content: [{type: 'text', text: 'ok'}]}),
    signal: AbortSignal.timeout(5000)
  });
  try {
    assert.match(link.folder, /[\\/]\.vidbricks[\\/]agent-turns[\\/]vidbricks-turn-/);
    const run = name => promisify(execFile)(process.execPath, [link.location, name], {encoding: 'utf8'});
    assert.match((await run('list')).stdout, /video_task/);
    assert.deepEqual(JSON.parse((await run('probe')).stdout),{ready:true,transport:'cli'});
    if(process.allowedNodeEnvironmentFlags.has('--permission')){
      await assert.rejects(promisify(execFile)(process.execPath,['--permission','--allow-fs-read=*',link.location,'video_task']),
        /TASK_CHANNEL_READONLY.*MCP/);
      assert.equal(fs.readdirSync(link.folder).some(name=>name.endsWith('.req')||name.endsWith('.tmp')),false);
    }
    assert.match((await run('context')).stdout, /"width": 1080/);
    assert.match((await run('skill')).stdout, /VidBricks/);
  } finally {
    await link.close();
    fs.rmSync(root, {recursive: true, force: true});
  }
  assert.equal(fs.existsSync(link.folder), false);
});

test('任务桥接媒体同时提供统一 inline block 和 CLI 文件回退', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vidbricks-agent-media-'));
  const link = await taskChannel({
    root,
    entry: {protocol: 'codex', command: process.execPath},
    catalog: {media: {description: 'Return media', inputSchema: {type: 'object'}}},
    context: {composition: 'demo'},
    execute: async () => ({content: [
      {type: 'image', mimeType: 'image/png', data: 'aGVsbG8='},
      {type: 'audio', mimeType: 'audio/wav', data: 'd29ybGQ='}
    ]}),
    signal: AbortSignal.timeout(5000)
  });
  try {
    const result = await exchange(link.folder, 'media', {});
    assert.equal(result.content[0].data, 'aGVsbG8=');
    assert.equal(result.content[1].data, 'd29ybGQ=');
    for (const block of result.content) {
      assert.match(block.file, /^[0-9a-f]{64}\.(png|wav)$/);
      assert(fs.statSync(path.join(link.folder, block.file)).isFile());
    }
  } finally {
    await link.close();
    fs.rmSync(root, {recursive: true, force: true});
  }
});

test('用户指代载荷独立于 Agent 读取方式，桥接工具保持可选', () => {
  const packet=referencePacket({
    request:'把选中的标题改成蓝色',
    context:{composition:'demo',frame:18,selection:['title'],mentions:[{text:'标题'}]},
    link:{ticket:'ticket-1',command:'/tmp/vb.mjs'},
    images:[{mimeType:'image/png',data:'abcd'}],
    catalog:{studio_selection:{description:'读取选择'},video_preview:{description:'读取预览'}},
    skill:videoGuide('skill')
  });
  const prompt=referencePrompt(packet);
  assert.equal(prompt.split('\n\n',1)[0],'把选中的标题改成蓝色');
  assert.match(prompt,/"title"/);
  assert.match(prompt,/标题/);
  assert.match(prompt,/原生工具、已授权工程目录和任务工具均可自主使用/);
  assert.doesNotMatch(prompt,/必须先使用项目资源工具/);
  assert.match(prompt,/资源不可见时必须返回诊断/);
  assert.match(prompt,/image\/png/);
  assert.match(prompt,/【VidBricks 默认 Skill】/);
  assert.match(prompt,/AI 决定如何创作/);
});

test('组件批注传输保留组件身份、实例集合和时间范围',()=>{
  assert.deepEqual(mentionPacket([{type:'component',name:'卡片',component:'Card',id:'Card',ids:['a','b'],detail:'Card',token:'@卡片',from:12,to:36,ignored:'drop'}]),[
    {type:'component',name:'卡片',token:'@卡片',id:'Card',from:12,to:36,detail:'Card',ids:['a','b'],component:'Card'}
  ]);
});

test('Agent 自主绑定 brief，宿主上下文使用传入的画布设置', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vidbricks-agent-context-'));
  const starter = path.resolve('starter');
  for (const file of ['vidbricks-project.json', 'vidbricks-refine.json'])
    fs.copyFileSync(path.join(starter, file), path.join(root, file));
  const doc = {
    manifest: readJson(path.join(root, 'vidbricks-project.json')),
    values: readRefinement(root).values
  };
  const events = [];
  const task = await createAgentDraft({
    root,
    id: 'LayeredScene',
    doc,
    prompt: '竖屏测试',
    settings: {width: 1080, height: 1920, fps: 30, seconds: 59},
    signal: AbortSignal.timeout(10000),
    report: event => events.push(event)
  });
  try {
    assert.deepEqual(task.context.canvas, {width: 1080, height: 1920, fps: 30, duration: 1770});
    assert.deepEqual(task.context.settings, {width: 1080, height: 1920, fps: 30, seconds: 59});
    assert.equal(events.some(event => event.tool === 'video_begin'), false);
    await task.execute('video_begin', {prompt: 'Agent选择时绑定', settings: {width: 640, height: 360, fps: 30, seconds: 3}});
    assert.equal(events.some(event => event.tool === 'video_begin'), true);
    const instruction = JSON.parse((await task.execute('video_task', {section: 'instruction'})).content[0].text);
    assert.equal(instruction.prompt, 'Agent选择时绑定');
    assert.equal(instruction.userPrompt, '竖屏测试');
  } finally {
    task.close();
    fs.rmSync(root, {recursive: true, force: true});
  }
});
