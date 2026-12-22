import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {hash} from '../src/files.mjs';
import {videoGuide} from '../src/video-guide.mjs';
import {assertSkillManifest,skillIdentity,skillManifest} from '../src/skill-manifest.mjs';
import {createAgentProfile} from '../src/agent-profile.mjs';

test('项目 Skill 主副本、videoGuide 和 Agent profile 使用同一个 manifest',()=>{
  const text=videoGuide('skill');
  const manifest=skillManifest({text});
  assert.equal(manifest.consistent,true);
  assert.equal(manifest.primary.sha256,hash(Buffer.from(text)));
  assert.equal(skillIdentity(text).bundleHash,manifest.bundleHash);
  const profile=createAgentProfile({skill:text,entry:{id:'test',protocol:'codex'}});
  assert.equal(profile.skill.hash,manifest.primary.sha256);
  assert.equal(profile.skill.bundleHash,manifest.bundleHash);
  assert.equal(profile.skill.consistent,true);
  assert.doesNotThrow(()=>assertSkillManifest(manifest,{text}));
});

test('配置 Skill 根后所有入口读取新的主副本，旧摘要会被拒绝',t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'vb-skill-root-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  fs.cpSync(path.resolve('skills/vidbricks'),path.join(root,'vidbricks'),{recursive:true});
  const file=path.join(root,'vidbricks/SKILL.md');
  const before=fs.readFileSync(file,'utf8');
  const previous=process.env.VIDBRICKS_SKILL_ROOT;
  process.env.VIDBRICKS_SKILL_ROOT=root;
  t.after(()=>{
    if(previous===undefined)delete process.env.VIDBRICKS_SKILL_ROOT;
    else process.env.VIDBRICKS_SKILL_ROOT=previous;
  });
  const original=skillManifest({text:before});
  fs.appendFileSync(file,'\n<!-- host primary revision -->\n');
  const changedText=fs.readFileSync(file,'utf8');
  const changed=skillManifest({text:changedText});
  assert.notEqual(changed.bundleHash,original.bundleHash);
  assert.equal(videoGuide('skill'),changedText);
  assert.equal(createAgentProfile({skill:changedText,entry:{id:'test',protocol:'acp'}}).skill.bundleHash,changed.bundleHash);
  assert.throws(()=>assertSkillManifest(original,{text:changedText}),/hash 不一致/);
});
