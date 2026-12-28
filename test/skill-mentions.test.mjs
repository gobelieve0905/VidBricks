import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {skillMentions,mentionedSkills,videoGuide} from '../src/video-guide.mjs';
import {referencePacket,referencePrompt} from '../src/agent-reference.mjs';

test('Skill 只有被 @ 明确提及时才解析本地专业 Skill',()=>{
  assert.deepEqual(skillMentions('制作一段视频'),[]);
  assert.deepEqual(skillMentions('制作一段视频，@casual-game-creative-director'),['casual-game-creative-director']);
  assert.deepEqual(skillMentions('按 @vidbricks/workspace 和 @skill:ad-art-direction 检查'),['workspace','ad-art-direction']);
  assert.deepEqual(skillMentions('联系 user@example.com，不加载 Skill'),[]);
});

test('Skill @ 别名去重并返回实际文档',()=>{
  const rows=mentionedSkills('@vidbricks @skill:vidbricks @vidbricks/authoring');
  assert.deepEqual(rows.map(row=>row.name),['skill','authoring']);
  assert.equal(rows[0].text,videoGuide('skill'));
  assert.equal(rows[1].text,videoGuide('authoring'));
});

test('普通工程任务只注入用户明确 @ 的 Skill',()=>{
  const prompt=referencePrompt(referencePacket({request:'制作买量广告 @ad-art-direction',freeCreation:true,
    requestedSkills:mentionedSkills('@ad-art-direction')}));
  assert.match(prompt,/【用户指定 Skill @ad-art-direction】/);
  assert.doesNotMatch(prompt,/【VidBricks 默认 Skill】/);
});

test('用户 @ CC Switch 管理的专业 Skill 时读取对应 SKILL.md',()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'vb-managed-skill-'));
  const name='vb-managed-demo';
  fs.mkdirSync(path.join(root,name));
  fs.writeFileSync(path.join(root,name,'SKILL.md'),'# 受控专业 Skill\n只在用户明确 @ 时启用。');
  const previous=process.env.VIDBRICKS_EXTRA_SKILL_ROOT;
  try{
    process.env.VIDBRICKS_EXTRA_SKILL_ROOT=root;
    assert.deepEqual(skillMentions(`请使用 @${name}`),[name]);
    assert.equal(mentionedSkills(`@${name}`)[0].text,'# 受控专业 Skill\n只在用户明确 @ 时启用。');
    assert.deepEqual(skillMentions(`联系 user@${name}.example，不加载 Skill`),[]);
  }finally{
    if(previous===undefined)delete process.env.VIDBRICKS_EXTRA_SKILL_ROOT;
    else process.env.VIDBRICKS_EXTRA_SKILL_ROOT=previous;
    fs.rmSync(root,{recursive:true,force:true});
  }
});
