import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {workspacePermissionAllowed,filesystemPermissionRequest} from '../src/agent-permissions.mjs';
import {matchProjectAssets} from '../src/agent-draft.mjs';
import {automaticSound,completeSound,explicitAudioRequest} from '../runtime/video-sound.mjs';

test('项目目录内默认放行，目录外仍需审批',()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'vb-permission-test-'));
  try{
    const inside=path.join(root,'public','scene.json');
    const outside=path.join(os.tmpdir(),'vb-outside.json');
    assert.equal(workspacePermissionAllowed(root,{cwd:root,paths:[inside]}),true);
    assert.equal(workspacePermissionAllowed(root,{cwd:root,paths:[outside]}),false);
    assert.equal(workspacePermissionAllowed(root,{cwd:root,command:`/bin/zsh -lc "cat '${inside}'"`}),true);
    assert.equal(workspacePermissionAllowed(root,{cwd:root,command:`/bin/zsh -lc "cat '${outside}'"`}),false);
    assert.equal(workspacePermissionAllowed(root,{cwd:root,command:'cat /etc/passwd'}),false);
    assert.equal(workspacePermissionAllowed(root,{cwd:root,command:'cat ~/outside.txt'}),false);
    assert.equal(workspacePermissionAllowed(root,{cwd:root,command:'cat "$HOME/outside.txt"'}),false);
    const spacedRoot=path.join(root,'素材 文件夹');
    assert.equal(workspacePermissionAllowed(root,{cwd:root,command:`cat '${spacedRoot}/字母 A.png'`}),true);
    assert.equal(workspacePermissionAllowed(root,{cwd:root,command:`cat '${path.join(os.tmpdir(),'外部 文件夹','字母 A.png')}'`}),false);
    assert.equal(workspacePermissionAllowed(root,{cwd:os.tmpdir(),command:'cat scene.json'}),false);
    assert.equal(filesystemPermissionRequest({fileSystem:{read:[inside]}}),true);
    assert.equal(filesystemPermissionRequest({network:true}),false);
    assert.equal(filesystemPermissionRequest({fileSystem:{read:[inside]},network:true}),false);
  }finally{fs.rmSync(root,{recursive:true,force:true});}
});

test('普通制作和广告均尊重声音选择，按需调用自动编排',()=>{
  assert.equal(explicitAudioRequest('制作一条休闲游戏广告，需要加 BGM'),true);
  assert.equal(automaticSound({objects:[]},'制作一条产品演示视频'),false);
  assert.equal(automaticSound({objects:[]},'制作一条休闲游戏广告'),false);
  assert.equal(automaticSound({objects:[]},'制作消除游戏广告，不要自动配乐'),false);
  const base={objects:[{id:'title',kind:'text',text:'A'}]};
  const scored=completeSound(base,{casualAd:true,brief:'制作一条休闲游戏广告',settings:{fps:30,seconds:3},files:[]});
  assert(scored.objects.some(row=>row.kind==='audio'&&row.name==='背景音乐'));
  assert(scored.objects.some(row=>row.kind==='audio'&&row.role==='sfx'));
  const accent=scored.objects.find(row=>row.name==='背景音乐')?.sound?.tracks.at(-1);
  assert(accent?.notes?.length);
  const existing=completeSound({objects:[{id:'music',kind:'audio',component:'Music',path:'bgm.wav'}],events:[{base:30}]},
    {casualAd:true,brief:'制作一条休闲游戏广告',settings:{fps:30,seconds:3},files:[]});
  assert(existing.objects.some(row=>row.name==='配乐重音'));
  assert.equal(completeSound(base,{casualAd:true,brief:'制作一条休闲游戏广告，不要 BGM 和音效',settings:{fps:30,seconds:3},files:[]}).objects.some(row=>row.kind==='audio'),false);
  const generic=completeSound(base,{brief:'制作一条产品演示视频',settings:{fps:30,seconds:3},files:[]});
  assert(generic.objects.some(row=>row.kind==='audio'&&row.name==='背景音乐'));
  assert.equal(explicitAudioRequest('制作消除广告，不要自动配乐'),false);
});

test('用户意图词和显式原件进入通用预读候选',()=>{
  const media=[
    {path:'Media/hero-card.png',kind:'image'},
    {path:'Media/score-track.mp3',kind:'audio'},
    {path:'Media/selected-reference.png',kind:'image',reference:true},
    {path:'Media/ordinary.jpg',kind:'image'}
  ];
  const candidates=matchProjectAssets(media,'使用 hero card 和 score track，并参考 selected reference');
  assert(candidates.some(row=>row.path==='Media/hero-card.png'));
  assert(candidates.some(row=>row.path==='Media/score-track.mp3'));
  assert(candidates.some(row=>row.path==='Media/selected-reference.png'));
});

test('未点名的项目媒体默认可读，显式 assets 仅用于缩小范围',async()=>{
  const {workspaceTool}=await import('../src/author-workspace.mjs');
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'vb-assets-default-'));
  try{
    fs.mkdirSync(path.join(root,'public','ui'),{recursive:true});
    fs.mkdirSync(path.join(root,'public','audio'),{recursive:true});
    fs.writeFileSync(path.join(root,'public','ui','marker.bin'),Buffer.from('marker asset'));
    fs.writeFileSync(path.join(root,'public','audio','theme.bin'),Buffer.from('theme asset'));
    const ctx={root,owner:{},manifest:{publicDir:'public'},assets:[
      {path:'ui/marker.bin',kind:'image'},
      {path:'audio/theme.bin',kind:'audio'}
    ],settings:{},task:{},values:{},scene:'{"objects":[]}',drawings:{},id:'LayeredScene'};
    const result=await workspaceTool(ctx,'video_run',{language:'javascript',source:`
      const marker=await vb.readBytes('assets/ui/marker.bin');
      const theme=await vb.readBytes('assets/audio/theme.bin');
      return marker.length+':'+theme.length;
    `});
    assert(!result.isError,result.content?.[0]?.text);
    const output=JSON.parse(result.content[0].text);
    assert.equal(output.code,0);
    assert.equal(output.result,'12:11');
    assert.deepEqual(output.assets,['ui/marker.bin','audio/theme.bin']);
  }finally{fs.rmSync(root,{recursive:true,force:true});}
});

test('临时目录名、安装位置和命令中的项目路径不能代替授权',()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'vb-permission-check-'));
  try{
    for(const file of ['/Applications/VidBricks.app/other','/tmp/vb-render-other/result','/bin/bash'])
      assert.equal(workspacePermissionAllowed(root,{paths:[file]}),false);
    for(const command of ['echo hello','cat '+root+'/a && echo more','cat '+root+'/a | other','node '+root+'/a.js'])
      assert.equal(workspacePermissionAllowed(root,{command}),false);
  }finally{fs.rmSync(root,{recursive:true,force:true});}
});
