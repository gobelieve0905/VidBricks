import './offline-environment.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {gameplayRequest} from '../src/creation-requirements.mjs';
import {creationIntent} from '../creation-intent.mjs';
import {expectations} from '../creation-verification.mjs';
import {mediaRole,gameplaySources} from '../production-evidence.mjs';
import {taskMedia} from '../../src/task-media.mjs';
import {deliveryIssue} from '../../src/design-review.mjs';
import {createAgentDraft} from '../../src/agent-draft.mjs';
import {fixture} from './creation-case.mjs';

test('主题、标题和素材用途不成为交互要求，明确演示及后续取消按原意处理',()=>{
  for(const prompt of ['一分钟讲座，谈谈 gameplay 的历史','制作游戏操作的说明卡','制作介绍游戏玩法',
    'Make a lecture about game mechanics.','Show the history of gameplay.','标题写“演示玩法”',
    '参考玩法，只要静态示意图','画面保持静止，参考原片玩法','@【素材 · capture.mov】 仅参考玩法',
    'Use @【Media · intro.mp4】 as a gameplay reference only.']){
    const intent=creationIntent({prompt});
    assert.equal(intent.user.original,prompt);
    assert.equal(expectations(intent).gameplay,undefined,prompt);
    assert.equal(deliveryIssue({prompt},null,'revision'),undefined,prompt);
  }
  for(const prompt of ['演示配对玩法','Show the game mechanics.','讲解并演示游戏操作','Explain and demonstrate gameplay.',
    '静态海报，随后演示玩法','制作一条玩法演示']){
    assert.equal(gameplayRequest(prompt)?.value,'demonstrate',prompt);
    assert.match(deliveryIssue({prompt},null,'revision'),/video_verify/);
    assert.equal(gameplayRequest(prompt,'不要参考玩法')?.value,'demonstrate');
    assert.equal(gameplayRequest(prompt,'取消玩法演示'),undefined);
    assert.equal(gameplayRequest(prompt,'整片保持静止'),undefined);
  }
});

test('仅绑定明确的玩法原片，区分否定、前后文、文件名、用途和必用',()=>{
  const file={path:'demo.mov',kind:'video',reference:true};
  const role=prompt=>mediaRole(file,prompt);
  for(const prompt of ['参考玩法 @【素材 · demo.mov】','参考玩法 @【Media · demo.mov】',
    '@【素材 · demo.mov】 仅参考玩法','Use @【Media · demo.mov】 as a gameplay reference.'])
    assert.equal(role(prompt),'gameplay',prompt);
  for(const prompt of ['不要参考玩法 @【素材 · demo.mov】','@【Media · demo.mov】 not a gameplay reference',
    '“参考玩法” @【素材 · demo.mov】','参考玩法 @【素材 · other.mov】，@【素材 · demo.mov】',
    '参考玩法 @【素材 · demo.mov】。不要参考玩法 @【素材 · demo.mov】'])
    assert.equal(role(prompt),'reference',prompt);
  assert.equal(mediaRole({...file,required:true},'仅参考玩法 @【素材 · demo.mov】'),'required');
  assert.equal(mediaRole({...file,reference:false},'演示玩法 @【素材 · demo.mov】'),'optional');
  const files=[{...file,role:'gameplay'},{...file,path:'other.mov',role:'reference'},{...file,path:'card.mp4',role:'ending'}];
  const request=gameplayRequest('参考这个素材的玩法');
  assert.deepEqual(gameplaySources(files,request),[files[0]]);
  assert.deepEqual(gameplaySources(files.slice(1),request),[]);
  assert.deepEqual(gameplaySources(files,gameplayRequest('演示玩法')),[]);
  assert.deepEqual(gameplaySources([files[1]],request),[files[1]]);
});

test('同名素材无法唯一定位时保持参考用途，明确路径只标注对应原件',()=>{
  const root=fs.mkdtempSync(path.join(process.env.VIDBRICKS_HOME,'references-'));
  const {doc}=fixture(root,false);
  const references=['album/front.svg','detail/front.svg'];
  for(const name of references){
    fs.mkdirSync(path.dirname(path.join(root,'public',name)),{recursive:true});
    fs.copyFileSync(path.join(root,'public','gel-1.svg'),path.join(root,'public',name));
  }
  const roles=prompt=>taskMedia(root,doc.manifest,{references,prompt}).filter(f=>f.reference)
    .sort((a,b)=>a.path.localeCompare(b.path)).map(f=>f.role);
  assert.deepEqual(roles('参考样式 @【素材 · front.svg】'),['reference','reference']);
  assert.deepEqual(roles('参考样式 @【Media · front.svg · detail/front.svg】'),['reference','style']);
  const prompt='参考玩法 @【素材 · album/front.svg】 参考样式 @【素材 · detail/front.svg】';
  const bound=taskMedia(root,doc.manifest,{references,prompt,required:[references[0]]}).find(f=>f.required);
  assert.equal(bound.role,'required');
  assert.equal(bound.referenceRole,'gameplay');
});

for(const old of [false,true])test('静态稿通过真实工具复核，参考不要求复用 · '+(old?'原有画面上的操作说明':'空工程制作历史讲座'),async t=>{
  const root=fs.mkdtempSync(path.join(process.env.VIDBRICKS_HOME,'reference-draft-'));
  const {id,doc}=fixture(root,old);
  const prompt=old?'参考图形样式 @【素材 · gel-0.svg】，制作一张游戏操作说明卡':'一分钟讲座，谈谈 gameplay 的历史';
  const task=await createAgentDraft({root,id,doc,prompt,signal:t.signal,references:old?['gel-0.svg']:[]});
  t.after(()=>task.close());
  const input={objects:[{kind:'text',id:'topic',size:[260,80],pivot:[320,130],text:old?'使用说明':'History'}]};
  if(old)input.objects.push({kind:'ellipse',id:'guide',pivot:[140,160],size:[40,40]});
  await task.execute('video_write',{path:'scene.json',content:JSON.stringify(input)});
  assert.ok(task.snapshot().next);
  assert.equal(task.snapshot().issue,undefined);
  assert.equal(task.snapshot().plan.scene.requiredAssets,undefined);
  const checked=await task.execute('video_verify',{});
  assert.ok(!checked.isError,checked.content[0].text);
  const report=JSON.parse(checked.content[0].text);
  assert.equal(report.changed,false);
  assert.equal(report.validation.action,undefined);
  assert.equal(report.delivery.status,'not_requested');
  assert.equal(task.snapshot().issue,undefined);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(root,'vidbricks-project.json'))),doc.manifest);
});
