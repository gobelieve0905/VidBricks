import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {spawnSync} from 'node:child_process';
import {eligible,files,fullPass,manifest,verify} from '../scripts/desktop/accepted-assets.mjs';
import {download} from '../scripts/desktop/distribution.mjs';

function temporary(t) {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'desktop-ci-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true,maxRetries:3}));
  return dir;
}

test('only a successful main rehearsal with both desktop and Windows groups can publish',()=>{
  const run={path:'.github/workflows/release.yml',head_branch:'main',head_sha:'abc',event:'workflow_dispatch',
    status:'completed',conclusion:'success'};
  assert(eligible(run,'abc'));
  for(const change of [{head_sha:'def'},{head_branch:'test'},{event:'push'},{path:'other.yml'},
    {status:'in_progress'},{conclusion:'failure'}])assert(!eligible({...run,...change},'abc'));
  const jobs=['preflight','windows-checks (unit)','windows-checks (runtime-1)','windows-checks (runtime-2)',
    'windows-checks (runtime-3)','windows-checks (integration)','desktop (windows-latest)',
    'desktop (macos-26)','acceptance'].map(name=>({name,conclusion:'success'}));
  assert(fullPass(jobs));
  for(const job of jobs) {
    assert(!fullPass(jobs.filter(j=>j!==job)));
    assert(!fullPass(jobs.map(j=>j===job?{...j,conclusion:'skipped'}:j)));
  }
});

test('正式预演与预览包的 Windows 全量检查路径互斥',()=>{
  const workflow=fs.readFileSync(path.join(path.resolve(import.meta.dirname,'..'),'.github/workflows/release.yml'),'utf8').replace(/\r\n/g,'\n');
  assert.match(workflow,/concurrency:\n  group: vidbricks-release-/);
  assert.match(workflow,/preflight:/);
  assert.match(workflow,/release-preflight\.mjs/);
  assert.match(workflow,/needs: \[identity, preflight\]/);
  assert.match(workflow,/github\.run_attempt <= 2/);
  assert.match(workflow,/release-summary:/);
  assert.match(workflow,/ATTEMPT: \$\{\{ github\.run_attempt \}\}/);
  assert.match(workflow,/未启动/);
  assert.match(workflow,/if: inputs\.rehearse && inputs\.platform != 'macos'/);
  assert.match(workflow,/fail-fast: true/);
  assert.match(workflow,/desktop:\n    needs: \[identity, preflight\]/);
  assert.match(workflow,/if: runner\.os == 'Windows' && env\.VIDBRICKS_PREVIEW == '1' && inputs\.rehearse != true/);
});

test('实时编辑回归先设置隔离状态目录再加载浏览器模块',()=>{
  const source=fs.readFileSync(path.join(path.resolve(import.meta.dirname,'..'),'scripts/verify-live.mjs'),'utf8');
  assert(source.indexOf('env.VIDBRICKS_HOME=')<source.indexOf("load('scripts/render/browser.mjs')"));
});

test('升级回归只放行已就绪工作区的正常终止信号',()=>{
  const source=fs.readFileSync(path.join(path.resolve(import.meta.dirname,'..'),'scripts/desktop/update-rehearsal.mjs'),'utf8');
  assert.match(source,/code===0\|\|\(ready&&signal==='SIGTERM'\)/);
  assert.match(source,/code===0\|\|signal==='SIGTERM'/);
  assert.match(source,/HOME:root,USERPROFILE:root,APPDATA:path\.join\(root,'Roaming'\)/);
  assert.match(source,/VIDBRICKS_TOOL_CACHE:rendererCache/);
  assert.match(source,/const originalAppData=process\.env\.APPDATA/);
  assert.match(source,/new Set\(roots\)/);
  assert.match(source,/User Shell Folders/);
  assert.match(source,/Local AppData/);
  assert.match(source,/if\(msg\.legacyChoice\)/);
  assert.match(source,/child\.stdin\.write\('stop\\n'\)/);
  assert.match(source,/VIDBRICKS_WORKSPACE_TRANSPORT:'loopback'/);
  assert.match(source,/async function stopDaemon\(\)/);
  assert.match(source,/attempt>=4/);
});

for(const platform of ['Windows','macOS'])test(platform+' binds release files to the original run and upgrade baseline',t=>{
  const dir=temporary(t);
  const id={sha:'abc',tag:'v2.0.0',previous:'v1.9.1',mode:'candidate',run:'123'};
  const names=files(platform,id.tag);
  assert.equal(names.length,platform==='Windows'?2:6);
  for(const name of names)fs.writeFileSync(path.join(dir,name),name);
  fs.writeFileSync(path.join(dir,'accepted.json'),JSON.stringify(manifest(dir,platform,id)));
  assert.deepEqual(verify(dir,platform,id),names);
  for(const change of [{mode:'replay'},{run:'124'},{sha:'def'},{previous:'v1.9.2'},{tag:'v2.0.1'}])
    assert.throws(()=>verify(dir,platform,{...id,...change}));
  fs.writeFileSync(path.join(dir,names[0]),'modified');
  assert.throws(()=>verify(dir,platform,id));
  fs.unlinkSync(path.join(dir,names[0]));
  assert.throws(()=>verify(dir,platform,id));
});

test('retry throttling and temporary errors only, with a fixed upper bound',async t=>{
  const file=path.join(temporary(t),'input'),waits=[];
  const sleep=async ms=>waits.push(ms);
  const responses=[new Response(null,{status:429,headers:{'Retry-After':'4'}}),
    new Response(null,{status:503}),new Response('ok')];
  await download('fixture',file,{sleep,request:async()=>responses.shift()});
  assert.equal(fs.readFileSync(file,'utf8'),'ok');
  assert.deepEqual(waits,[4000,2000]);
  for(const [status,expected] of [[404,1],[500,4]]) {
    let calls=0;
    const request=async()=>{calls++;return new Response(null,{status});};
    await assert.rejects(download('fixture',file+status,{sleep,request}),new RegExp(String(status)));
    assert.equal(calls,expected);
  }
});

if(process.platform==='darwin')test('missing media encoder aborts integration before running any fixture',t=>{
  const result=spawnSync(process.execPath,['runtime/test/verify-workflow.mjs'],{
    env:{...process.env,PATH:temporary(t)},encoding:'utf8',timeout:10000});
  assert.equal(result.status,1);
  assert.match(result.stderr,/ffmpeg ENOENT/);
});

if(process.platform==='darwin')test('both parallel groups must succeed on macOS',t=>{
  const dir=temporary(t);
  for(const name of ['npm','node'])fs.writeFileSync(path.join(dir,name),
    '#!/bin/bash\n[[ "${0##*/}" != "$FAIL" ]]\n',{mode:0o755});
  for(const fail of ['','node','npm']) {
    const result=spawnSync('/bin/bash',['scripts/desktop/macos-checks.sh'],{encoding:'utf8',
      env:{...process.env,PATH:dir+':'+process.env.PATH,FAIL:fail,RUNNER_TEMP:dir,GITHUB_STEP_SUMMARY:path.join(dir,'summary')}});
    assert.equal(result.status,fail?1:0,result.stderr);
  }
});
