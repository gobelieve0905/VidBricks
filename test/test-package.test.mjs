import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {execFileSync} from 'node:child_process';
import {nextTag,selectTestTag,testTag,stampArchive,labelPackages} from '../scripts/desktop/test-package.mjs';
import {buildIdentity,describeBuild,displayVersion} from '../runtime/build-identity.mjs';
import {runtimeDiagnostic} from '../src/runtime-diagnostic.mjs';
const {name,version}=JSON.parse(fs.readFileSync(new URL('../package.json',import.meta.url)));
const tar=process.platform==='win32'?'tar.exe':'/usr/bin/tar';
function folder(t){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'vb-构建 '));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true,maxRetries:3}));
  return root;
}

const input={commit:'abcdef0'.padEnd(40,'1'),day:'20261230'};
const first=nextTag(input);
const repeated=nextTag({...input,existing:['test/'+version+'-'+first]});
test('测试包按本版本的 Git 标签及已有输出排序，不复用序号',()=>{
  assert.equal(first,'test-p1.20261230.abcdef0');
  assert.equal(repeated,'test-p2.20261230.abcdef0');
  const existing=['test/'+version+'-test-p9.20261228.a123456',version+'-test-p11.20261228.a123456',
    'test/99.100.123-test-p30.20261228.a123456','test/'+version+'-test-p25.20261301.a123456'];
  assert.equal(nextTag({...input,existing,step:2}),'test-p13.20261230.abcdef0');
  assert.equal(nextTag({...input,existing}),'test-p12.20261230.abcdef0');
  assert.throws(()=>selectTestTag('test/'+version+'-test-p9.20261228.not-a-sha'),/标签/);
  assert.throws(()=>selectTestTag('test/other-'+first),/标签/);
});
test('正式版、历史测试包和新测试标识的兼容与校验',()=>{
  for(const tag of [first,repeated,'test.ci.121.3','test.20261220010101.abc123'])
    assert.equal(testTag({VIDBRICKS_PREVIEW:'1',VIDBRICKS_TEST_TAG:tag}),tag);
  for(const tag of ['test-p0.20261001.123abcd','test-p2.20260229.123abcd','test-p1.20260609.xyz9876','test/'+version+'-'+first])
    assert.throws(()=>testTag({VIDBRICKS_TEST_TAG:tag}),/无效/);
  assert.equal(testTag({VIDBRICKS_PREVIEW:'0'}),undefined);
  assert.equal(displayVersion({version}),version);
  for(const tag of [first,repeated,'test.ci.121.3','test.20261220010101.abc123'])
    assert.equal(displayVersion({version,testTag:tag}),version+'-'+tag);
  assert.throws(()=>testTag({VIDBRICKS_PREVIEW:'1'}),/缺少/);
  assert.throws(()=>testTag({VIDBRICKS_PREVIEW:'0',VIDBRICKS_TEST_TAG:first}),/正式/);
  for(const tag of ['test../abc','test.foo','test.1.a\n','test.a.'+'b'.repeat(64)])
    assert.throws(()=>testTag({VIDBRICKS_TEST_TAG:tag}),/无效/);
});

for(const [platform,tag,files] of [
  ['macOS',first,['mac-arm64.zip','mac-arm64.dmg']],
  ['Windows',repeated,['win-x64-Portable.zip','win-x64-Setup.exe']]
])test(platform+' 测试包名称、插件和内置版本一致，拒绝错标或覆盖',t=>{
  const dir=folder(t);
  const cli=name+'-'+version+'.tgz';
  const archive=path.join(dir,cli);
  const plugin='package/plugins/vidbricks/.codex-plugin/plugin.json';
  fs.mkdirSync(path.dirname(path.join(dir,plugin)),{recursive:true});
  for(const file of ['package/package.json',plugin])fs.writeFileSync(path.join(dir,file),JSON.stringify({name,version}));
  execFileSync(tar,['-czf',cli,'package'],{cwd:dir});
  stampArchive(archive,tag);
  const read=file=>JSON.parse(execFileSync(tar,['-xzOf',cli,file],{cwd:dir}));
  assert.equal(read('package/package.json').vidbricksTestTag,tag);
  assert.equal(read(plugin).version,version+'-'+tag);
  assert.throws(()=>stampArchive(archive,first),/新构建/);
  assert.throws(()=>labelPackages(dir,tag===first?repeated:first),/不一致/);
  const outputs=['VidBricks-Codex.zip','VidBricks-Skill-v'+version+'.zip',...files.map(end=>'VidBricks-'+version+'-'+end)];
  for(const name of outputs)fs.writeFileSync(path.join(dir,name),'');
  const collision=path.join(dir,'VidBricks-Codex-'+version+'-'+tag+'.zip');
  fs.writeFileSync(collision,'existing');
  assert.throws(()=>labelPackages(dir,tag),/已存在/);
  assert.equal(fs.readFileSync(collision,'utf8'),'existing');
  fs.unlinkSync(collision);
  labelPackages(dir,tag);
  assert.equal(fs.readdirSync(dir).filter(file=>file.includes(version+'-'+tag)).length,outputs.length+1);
});

test('同版本同内容不同测试标识，工程诊断能独立识别',t=>{
  const root=folder(t);
  const cli=path.join(root,'node_modules/vidbricks');
  const {active}=runtimeDiagnostic(root);
  for(const file of ['bin.mjs',...Object.keys(active.probes)]){
    fs.mkdirSync(path.dirname(path.join(cli,file)),{recursive:true});
    fs.copyFileSync(new URL('../'+file,import.meta.url),path.join(cli,file));
  }
  const set=vidbricksTestTag=>fs.writeFileSync(path.join(cli,'package.json'),JSON.stringify({name,version,vidbricksTestTag}));
  set();
  assert.equal(runtimeDiagnostic(root).projectCli.status,'probes-match');
  const tag=first;
  set(tag);
  const identity=buildIdentity(path.join(cli,'runtime'));
  assert(describeBuild(identity,0).includes(version+'-'+tag));
  const {projectCli}=runtimeDiagnostic(root);
  assert.equal(projectCli.testTag,tag);
  assert.deepEqual(projectCli.different,['package.json']);
});
