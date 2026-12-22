import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {fixture} from './creation-case.mjs';
import {saveJson} from '../../src/files.mjs';
import {
  createCodeVideoPipeline,
  pipelineFingerprint,
  assertCodeVideoPipelineParity
} from '../../src/code-video-pipeline.mjs';
import {createProjectWorkspaceView} from '../../src/agent-workspace-view.mjs';
import {makeMcpServer} from '../../src/mcp.mjs';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

/**
 * Build a disposable project with an explicit font and an audio asset. The
 * bytes are deterministic test fixtures and never leave the temporary tree.
 */
function project(t, label) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), `vb-pipeline-${label}-`));
  t.after(() => fs.rmSync(root, {recursive: true, force: true}));
  const body = fixture(root);
  const manifest = body.doc.manifest;
  const scene = manifest.compositions[0];
  const fontPath = `fonts/${label}.woff2`;
  fs.mkdirSync(path.join(root, 'public/fonts'), {recursive: true});
  fs.writeFileSync(path.join(root, 'public', fontPath), Buffer.from(`VidBricks fixture font ${label}\n`));
  scene.objects.push({
    id: `caption-${label}`,
    kind: 'text',
    text: `Pipeline ${label}`,
    font: fontPath,
    fontSize: 24,
    pivot: [24, 24],
    from: 0,
    to: 89
  });
  saveJson(path.join(root, 'vidbricks-project.json'), manifest);
  // Keep a project-local lock so the contract does not accidentally resolve
  // dependencies from the host process or another checkout.
  fs.copyFileSync(path.join(repo, 'starter/dependency-lock.json'), path.join(root, 'dependency-lock.json'));
  return {
    root,
    directory: root,
    manifest,
    scene
  };
}

function surfaces(projectData) {
  return ['window', 'task', 'project-mcp', 'cli'].map(surface => [
    surface,
    // surface is intentionally transport metadata. The pipeline contract is
    // created from the same project snapshot regardless of its caller.
    createCodeVideoPipeline({...projectData, mode: 'preview', surface})
  ]);
}

const fingerprint = profile => pipelineFingerprint(profile);

function requiredProfileFields(profile) {
  for (const field of ['runtime', 'renderer', 'encoder', 'audio', 'dependencies', 'fonts']) {
    assert.ok(Object.hasOwn(profile, field), `代码视频 contract 缺少 ${field}`);
  }
}

test('两个独立工程的四个入口共享同一运行时、依赖、字体、渲染器和音频 contract', async t => {
  const first = project(t, 'alpha');
  const second = project(t, 'beta');

  for (const data of [first, second]) {
    const entries = surfaces(data);
    const profiles = entries.map(([, profile]) => profile);
    profiles.forEach(requiredProfileFields);
    const fingerprints = profiles.map(fingerprint);
    assert.equal(new Set(fingerprints).size, 1,
      `${data.root} 的入口 contract 指纹不一致`);
    const workspaceView = createProjectWorkspaceView({root: data.root});
    assert.equal(fingerprint(workspaceView.codeVideoPipeline), fingerprints[0],
      '工作区资源视图必须使用相同的代码视频 contract');
    assert.equal(fingerprint(workspaceView.execute('project_context').codeVideoPipeline), fingerprints[0],
      'project_context 返回的 contract 必须与运行时一致');
    const mcp = makeMcpServer(data.root);
    assert.equal(fingerprint(mcp.codeVideoPipeline), fingerprints[0],
      'MCP server 必须使用相同的代码视频 contract');
    await mcp.close();
    const exported = createCodeVideoPipeline({...data, mode: 'export'});
    assert.equal(fingerprint(exported), fingerprints[0],
      'preview、review、export 只改变生命周期模式，不能改变运行时能力指纹');
    assert.match(fingerprints[0], /^[a-f0-9]{64}$/,
      '代码视频 contract 指纹必须是稳定的 SHA-256');
    for (const [surface, profile] of entries) {
      assert.equal(profile.surface, undefined,
        `${surface} 不得把入口名称写入可比较 contract`);
    }
  }

  // Project resources remain part of the contract. Distinct font bytes and
  // project manifests must not silently collapse into one global profile.
  const firstFingerprint = fingerprint(surfaces(first)[0][1]);
  const secondFingerprint = fingerprint(surfaces(second)[0][1]);
  assert.notEqual(firstFingerprint, secondFingerprint,
    '不同工程的字体或资源变化必须反映到 contract 指纹');
});

test('运行时、依赖、渲染器、字体和音频管线漂移会被跨入口 parity 检查拒绝', t => {
  const data = project(t, 'negative');
  const profiles = Object.fromEntries(surfaces(data));
  const reference = profiles.window;
  requiredProfileFields(reference);

  for (const [field, change] of [
    ['runtime', value => ({...(value ?? {}), stage: 'drifted-test-stage'})],
    ['dependencies', value => ({...(value ?? {}), workspaceLock: {
      ...(value?.workspaceLock ?? {}),
      sha256: '1'.repeat(64)
    }})],
    ['renderer', value => ({...(value ?? {}), shell: {...(value?.shell ?? {}), version: 'drifted-test-shell'}})],
    ['encoder', value => ({...(value ?? {}), version: 'drifted-test-encoder'})],
    ['fonts', value => ({...(value ?? {}), files: [
      ...(value?.files ?? []),
      {path: 'fonts/unauthorized.woff2', sha256: '0'.repeat(64)}
    ]})],
    ['audio', value => ({...(value ?? {}), backend: 'drifted-test-encoder'})]
  ]) {
    const changed = structuredClone(reference);
    changed[field] = change(changed[field]);
    assert.notEqual(fingerprint(changed), fingerprint(reference),
      `${field} 漂移必须改变 contract 指纹`);
    assert.throws(() => assertCodeVideoPipelineParity(reference, changed),
      /contract|指纹|parity|一致/i,
      `${field} 漂移必须被 parity 检查拒绝`);
  }

  const observed = structuredClone(reference);
  observed.renderer.identity = {shell: {id: 'chrome-headless-shell', version: 'observed', sha256: 'a'.repeat(64)}};
  assert.equal(fingerprint(observed), fingerprint(reference),
    '实际工具 SHA 只用于启动校验，不应改变跨入口能力指纹');
});
