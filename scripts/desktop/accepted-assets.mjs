// Only a successful, full rehearsal on main can supply a stable tag. Preview
// and historical replay runs cannot produce artifacts in this namespace.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {checkVersions,digest} from './update-fixture.mjs';

export function files(os,tag) {
  const version=tag.slice(1),prefix='VidBricks-'+version;
  if(os==='Windows')return [prefix+'-win-x64-Setup.exe',prefix+'-win-x64-Portable.zip'];
  assert.equal(os,'macOS');
  return [prefix+'-mac-arm64.dmg',prefix+'-mac-arm64.zip','vidbricks-'+version+'.tgz',
    'VidBricks-Codex.zip','VidBricks-Skill-'+tag+'.md','VidBricks-Skill-'+tag+'.zip'];
}

export function manifest(folder,os,identity) {
  checkVersions(identity.previous,identity.tag);
  const assets={};
  for(const name of files(os,identity.tag)) {
    const file=path.join(folder,name),stat=fs.lstatSync(file);
    assert(stat.isFile()&&stat.size>0,name);
    assets[name]=digest(file);
  }
  return {...identity,os,assets};
}

export function verify(folder,os,identity) {
  const expected=manifest(folder,os,identity);
  assert.deepEqual(fs.readdirSync(folder).sort(),[...Object.keys(expected.assets),'accepted.json'].sort());
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(folder,'accepted.json'),'utf8')),expected);
  return Object.keys(expected.assets);
}

export function eligible(run,sha) {
  return run.event==='workflow_dispatch'&&run.path==='.github/workflows/release.yml'&&
    run.head_branch==='main'&&run.head_sha===sha&&run.status==='completed'&&run.conclusion==='success';
}

export function fullPass(jobs) {
  return ['preflight','windows-checks (unit)','windows-checks (runtime-1)','windows-checks (runtime-2)',
    'windows-checks (runtime-3)','windows-checks (integration)','desktop (macos-26)',
    'desktop (windows-latest)','acceptance'].every(name=>jobs.some(j=>j.name===name&&j.conclusion==='success'));
}

const gh=(...args)=>execFileSync('gh',args,{encoding:'utf8',stdio:['ignore','pipe','inherit']});
const api=endpoint=>JSON.parse(gh('api','repos/'+process.env.GITHUB_REPOSITORY+'/actions/'+endpoint));
const platforms=['macOS','Windows'];
const artifact=(id,os)=>[id.mode,id.previous,id.tag,os].join('-');

function findRun(identity) {
  const {sha}=identity;
  const runs=api('workflows/release.yml/runs?branch=main&event=workflow_dispatch&status=success&head_sha='+sha+'&per_page=100');
  for(const run of runs.workflow_runs.filter(run=>eligible(run,sha))) {
    const base='runs/'+run.id;
    const {artifacts}=api(base+'/artifacts?per_page=100');
    if(platforms.every(os=>artifacts.some(a=>!a.expired&&a.name===artifact(identity,os)))&&
       fullPass(api(base+'/jobs?per_page=100').jobs))return String(run.id);
  }
  throw Error('未找到同一提交、版本和升级基准的有效双平台验收，请在 main 重新演练');
}

if(import.meta.main) {
  const {GITHUB_SHA:sha,GITHUB_RUN_ID:run,GITHUB_REF:ref,RUNNER_OS:os,RUNNER_TEMP:temp,
    CANDIDATE_TAG:tag,PREVIOUS_TAG:previous,ACCEPTANCE_MODE:mode}=process.env;
  checkVersions(previous,tag);
  assert.equal(tag,'v'+JSON.parse(fs.readFileSync('package.json','utf8')).version);
  assert(['candidate','replay'].includes(mode));
  const identity={sha,tag,previous,mode};
  const command=process.argv[2];
  if(command==='seal') {
    assert.equal(ref,'refs/heads/main');
    const folder=path.join(temp,'accepted');
    fs.mkdirSync(folder);
    const data=manifest('releases',os,{...identity,run});
    for(const name of Object.keys(data.assets))fs.copyFileSync(path.join('releases',name),path.join(folder,name));
    fs.writeFileSync(path.join(folder,'accepted.json'),JSON.stringify(data));
  } else {
    assert(['audit','promote'].includes(command));
    if(command==='promote') {
      assert.equal(ref,'refs/tags/'+tag);
      assert.equal(mode,'candidate');
    } else assert.equal(ref,'refs/heads/main');
    const source=command==='promote'?findRun(identity):run;
    console.log('核对双平台验收产物',source,identity);
    fs.mkdirSync('release-assets');
    for(const platform of platforms) {
      const folder=path.join(temp,'download-'+platform);
      gh('run','download',source,'--name',artifact(identity,platform),'--dir',folder);
      for(const name of verify(folder,platform,{...identity,run:source}))
        fs.copyFileSync(path.join(folder,name),path.join('release-assets',name));
    }
    assert.equal(fs.readdirSync('release-assets').length,8);
  }
}
