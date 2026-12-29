import test from 'node:test';
import assert from 'node:assert/strict';
import {chatTitle,intent,messageAction,shotScope} from '../src/editor/intent.mjs';
import {candidateBrief,forkCandidate} from '../src/editor/assistant-references.mjs';

test('从当前候选接手时只带工程与用户要求，不带聊天记录、旧权限、临时图片或专项判断',()=>{
  const token='@【素材 · 线路】',prompt='  按 '+token+' 的路线画示意图。\n保留 task-list 标题。  ';
  const original={token,type:'asset',path:'map.svg',purpose:'reference-only'};
  const request=candidateBrief({prompt,references:[original,{token:'@【无关】',path:'private'}],files:['voice.wav'],
    chatImages:[{data:'private'}],conversation:[{prompt:'private'}],reviewProfile:'private'});
  original.purpose='excluded';
  const scope={kind:'range',from:30,to:64,targets:['line']};
  const next={title:'Route'},proof={revision:'v2'};
  const start=forkCandidate({request,scope,brief:'private',turn:{prompt:'private'},result:{
    native:true,next,proof,summary:'private',answer:'private',checked:true,coverage:'private',
    nativeSession:'private',agent:'private',design:{status:'approved'}}},['unrelated']);
  assert.equal(start.text,prompt);
  assert.deepEqual(start.selection,['line']);
  assert.deepEqual(start.files,['voice.wav']);
  assert.equal(start.tokens.size,1);
  assert.equal(start.tokens.get(token).purpose,'reference-only');
  assert.ok(start.fromProject.temporary);
  assert.ok(!JSON.stringify(start).includes('private'));
  const [step]=start.steps;
  assert.deepEqual(step.scope,scope);
  assert.equal(step.result.next,next);
  assert.equal(step.result.proof,proof);
  assert.ok(!step.result.checked&&step.result.revalidated&&!step.result.design);
});

test('从咨询或仅有手调的工程新开对话不沿用历史，含私密字段的要求留在原会话',()=>{
  const selection=['title'];
  for(const source of [undefined,{brief:'private',result:{answer:'private'}}]){
    const start=forkCandidate(source,selection);
    assert.equal(start.text,'');
    assert.deepEqual(start.selection,selection);
    assert.equal(start.steps.length,0);
  }
  for(const params of [{prompt:'私人批注',privateNotes:true},{prompt:'api_key=example'},{prompt:'Bearer example'},
    {prompt:'sk-sample'},{prompt:'https://user:password@example.invalid/'}]){
    const request=candidateBrief({...params,files:['private']});
    const start=forkCandidate({request,result:{native:true,next:{}}},selection);
    assert.equal(start.text,'');
    assert.ok(start.fromProject.withheld);
    assert.deepEqual(start.files,[]);
  }
  assert.throws(()=>forkCandidate({result:{native:true,previewOnly:true,next:{}}},selection),/草稿|draft/);
});

test('automatic actions respect selection and read-only requests',()=>{
  assert.equal(intent('参考@【素材 · demo.mp4】做一个竖屏视频'),'generate');
  assert.equal(intent('调整一下轨道颜色',{video:true}),'generate');
  assert.equal(intent('帮我优化动画',{selected:true,video:true}),'refine');
  assert.equal(intent('让选中的卡片按下后回弹。不要改动其他元素、声音和时段，给我预览，不应用。',{selected:true}),'refine');
  assert.equal(intent('重新生成这张卡片的动效，先只预览',{selected:true}),'refine');
  assert.equal(intent('不要修改，只分析其他图层',{selected:true}),'consult');
  assert.equal(intent('给我一些优化建议，不要修改',{video:true}),'consult');
  assert.equal(intent('第二个镜头重新设计一下'),'rebuild');
  assert.equal(intent('制作视频',{master:false}),'refine');
  assert.equal(intent('调整@【图层 · 视频标题】的位置'),'refine');
  assert.equal(intent('先给我看看分镜'),'generate');
  assert.equal(intent('再大一点',{video:true}),'refine');
  assert.equal(intent('让它弹出来',{selected:true}),'refine');
  assert.equal(intent('为什么这个动画不够流畅',{selected:true}),'consult');
  assert.equal(intent('修改标题动画'),'refine');
  assert.equal(intent('只改第二个镜头的标题',{video:true}),'refine');
  for(const request of ['不要修改，但可以直接改标题','只分析，接着替换素材','先别改，告诉我问题，然后修复标题'])
    assert.equal(messageAction(request,{selected:true}),'refine',request);
});

test('message text cannot operate the editor history, with or without references and live previews',()=>{
  for(const text of ['undo','撤销上一步','恢复快照','previous version','回到上一版','查看版本历史',
    '回到上一版 @【图层 · 报价】','@【素材 · opening.png】 restore previous','“撤回上轮”写在画面里，不要撤回']){
    for(const context of [{},{selected:true,preview:true},{master:false},{video:true}]){
      assert(!['undo','previous','restore'].includes(messageAction(text,context)),text);
    }
  }
});

test('shot numbers target exact frame intervals and missing shots never expand the scope',()=>{
  const shots=Array.from({length:12},(_,i)=>({kind:'range',from:i*20,to:i*20+20}));
  assert.deepEqual(shotScope('第二个镜头重新设计一下',shots),shots[1]);
  assert.deepEqual(shotScope('第十二个镜头',shots),shots[11]);
  assert.deepEqual(shotScope('shot #3',shots),shots[2]);
  assert.throws(()=>shotScope('第 15 个镜头',shots),/找不到/);
  assert.equal(shotScope('@【素材 · 第4个镜头.mp4】',shots),undefined);
});

test('chat titles omit long media references and introductory phrases',()=>{
  assert.equal(chatTitle('参考@【素材 · summer.mp4】帮我生成一个字母视频。尺寸 1080x1920'),'字母视频');
});

test('参考玩法换 UI 时尺寸描述属于整片，保留显式局部修改',async()=>{
  const {requestScope}=await import('../src/creation-impact.mjs');
  const scene={objects:[{id:'panel'}]};
  const prompt='参考这个素材的玩法@【素材 · Mahjong-720 X 1280.mp4】，我要将这个素材的mahjong UI替换成Bubble的UI（字体大小、尺寸保持一致）@【素材 · tank-alt.png】';
  assert.equal(intent(prompt),'generate');
  assert.equal(requestScope(scene,{prompt}).kind,'legacy');
  assert.throws(()=>requestScope(scene,{prompt:'尺寸改为52'}),/无法确定/);
  assert.equal(intent('参考@【素材 · tank.png】生成一张图片'),'consult');
});

test('提问、试验和建议措辞不会剥夺原生会话的创作能力，明确只读要求按原话保留',()=>{
  for(const request of ['能否把这个改得更轻一点？','不要修改其他图层，能试试选区的配色吗？','Can you make it pop?','将标题改为“只提建议”','Do not edit other layers. Can you animate this?','Set title to "read only"?','回到上一版再试试柔光？'])
    assert.equal(messageAction(request,{selected:true,preview:true}),'refine');
  assert.equal(messageAction('能否先看素材再决定怎么剪？'),'generate');
  for(const request of ['只分析','不要修改，看看候选','read only, suggest a change?','Review only. What should I improve?','只要建议','Do not edit anything.'])
    assert.equal(messageAction(request,{selected:true}),'consult');
});
