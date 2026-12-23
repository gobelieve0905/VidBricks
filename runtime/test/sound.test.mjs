import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {completeSound} from '../video-sound.mjs';
import {assistant} from '../../test/legacy/runtime/assistant.mjs';
import {prepare} from '../host.mjs';
import {fixture} from './creation-case.mjs';
import {studioAgent} from '../../test/legacy/runtime/studio-agent.mjs';
import {presets,score,synth,readScore} from '../src/sound.mjs';
import {readPcm} from '../../scripts/render/read-audio.mjs';
import {exportBundle,installBundle} from '../resource-store.mjs';
import {unpack} from '../src/resource-package.mjs';
import {withPage} from '../../scripts/render/browser.mjs';
import {startEditor} from '../editor.mjs';

function temp(t){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'vb-sound-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  return root;
}
test('音效与配乐可再现，兼容混音解码，拒绝超限',()=>{
  for(const name of presets){
    const data=synth(score(name));
    assert.deepEqual(synth(readScore(data)),data);
    assert.ok(readPcm(Buffer.from(data)).some(v=>v>.01));
  }
  assert.throws(()=>synth({...score('arcade'),seconds:61}));
  assert.throws(()=>synth({...score('coin'),tracks:[{wave:'script',notes:[]}]}));
});
test('模拟创作自写乐谱和滑音，跨工程导出音频保留配方并去重',async t=>{
  const directory=temp(t),target=temp(t),body=fixture(directory,false);
  fixture(target,false);
  const music={kind:'music',bpm:80,beats:4,tracks:[{wave:'triangle',notes:[[0,2,53],[2,2,60]]}]};
  const fx={kind:'sfx',tracks:[{wave:'sine',notes:[[0,.25,44,.3,75]]}]};
  fs.mkdirSync(path.join(directory,'public/Media'));
  fs.writeFileSync(path.join(directory,'public/Media/original.wav'),synth(music));
  const objects=[{id:'title',link:'press',kind:'text',text:'晨光',motion:{y:'12*(1-t)'}},
    {id:'bed',kind:'audio',sound:music},{id:'fx',anchor:'title',link:'press',kind:'audio',from:15,sound:fx}];
  const ctx={directory,signal:AbortSignal.timeout(30000),state:{job:body.doc,registry:new Map()},
    invoke:async({studio})=>JSON.stringify(studio?{objects}:{pass:true})};
  const result=await studioAgent(ctx,{...body,prompt:'晨光标题，原创配乐和音效'},body.media,{});
  const rows=result.scene.objects.filter(n=>n.audio);
  assert.deepEqual(rows.map(n=>n.component),['Music','AgentSfx']);
  assert.equal(rows[1].to,23);
  assert.equal(rows[0].content.asset.default,'Media/original.wav');
  const items=rows.map(n=>({name:n.id,path:n.content.asset.default}));
  const {manifest}=body.doc;
  const pack=exportBundle(directory,manifest,items);
  const data=unpack(fs.readFileSync(pack.location));
  const {files}=await installBundle(target,manifest,data);
  assert.deepEqual(files.map(f=>readScore(fs.readFileSync(path.join(target,'public',f.path)))),[music,fx]);
  assert.ok((await installBundle(target,manifest,data)).files.every(f=>f.reused));
});
test('开启自动声音后生成配乐与动作音效，不增加请求',async t=>{
  const directory=temp(t),body=fixture(directory,false);
  const program={objects:[{id:'title',kind:'text',text:'晨光',motion:{y:'12*(1-t)'}}]};
  let calls=0;
  const ctx={directory,signal:AbortSignal.timeout(30000),state:{job:body.doc,registry:new Map()},
    invoke:async({studio})=>{if(studio)calls++;return JSON.stringify(studio?program:{pass:true});}};
  const result=await studioAgent(ctx,{...body,autoSound:true,prompt:'晨光标题轻轻上移'},body.media,{});
  assert.equal(calls,1);
  const voices=result.scene.objects.filter(n=>n.audio);
  assert.equal(voices.filter(n=>n.component==='Music').length,score('dream').tracks.length+1,'卡点重音应作为独立音乐声部');
  assert.equal(voices.filter(n=>n.component==='AgentSfx').length,score('sweep').tracks.length);
  for(const voice of voices)assert.equal(readScore(fs.readFileSync(path.join(directory,'public',voice.content.asset.default))).tracks.length,1);
  assert.equal(result.scene.objects.at(-1).anchor,'title');
  const config={settings:body.settings,brief:'制作游戏广告',files:[{name:'bgm.wav',path:'bgm.wav',kind:'audio'}]};
  assert.equal(completeSound(program,config).objects[1].path,'bgm.wav');
  assert.deepEqual(completeSound(program,{...config,brief:'纯画面，静音'}),program);
  const narration={objects:[{id:'voice',kind:'audio',role:'narration',path:'voice.wav'}]};
  assert.deepEqual(completeSound(narration,{...config,brief:'不要静音，不要配乐，只保留旁白'}),narration);
  const voiceOnly={objects:[...program.objects,...narration.objects]};
  assert.deepEqual(completeSound(voiceOnly,{...config,brief:'只保留旁白'}),voiceOnly);
  assert.throws(()=>completeSound(narration,{...config,brief:'整片静音'}),/明确禁止/);
  for(const soundtrack of [false,{music:false,effects:false}]){
    const input={...program,soundtrack};
    assert.deepEqual(completeSound(input,config).objects,program.objects);
    const filled=completeSound(program,config);
    assert.equal(filled.objects[1].path,'bgm.wav');
    assert.equal(filled.objects[2].anchor,'title');
    assert.deepEqual(completeSound(filled,config),filled);
    assert.deepEqual(completeSound(input,{...config,brief:'无声'}).objects,program.objects);
    const musicOnly=completeSound(program,{...config,brief:'no sound effects'});
    assert.equal(musicOnly.objects.length,2);
    assert.equal(musicOnly.objects[1].path,'bgm.wav');
  }
});
test('尊重 authored 的空轨，不擅自添加声音',()=>{
  const program={soundtrack:'authored',objects:[{id:'shape',kind:'rectangle',keys:[{f:0},{f:12,x:20}]}]};
  const result=completeSound(program,{brief:'制作一条产品演示视频',files:[],settings:{fps:30,seconds:3}});
  assert.deepEqual(result,program);
});
test('音频页仅从现有音频进入参数编辑，支持试听、调整和另存配乐',async t=>{
  const directory=temp(t);
  fs.cpSync(new URL('../../starter',import.meta.url),directory,{recursive:true,filter:source=>path.basename(source)!=='.vidbricks'});
  fs.writeFileSync(path.join(directory,'public/demo.wav'),synth(score('arcade')));
  const editor=await startEditor({directory});
  try{
    await withPage({script:'window.seekFrame=async()=>{}',job:{scene:{width:1470,height:940}}},async({page})=>{
      page.setDefaultTimeout(6000);
      await page.evaluateOnNewDocument(()=>{
        const local=window.fetch.bind(window);
        window.fetch=(url,opts)=>url==='/ai'?Promise.resolve(Response.json({models:[]})):local(url,opts);
      });
      await page.goto(editor.url);
      await page.waitForFunction(()=>window.vidbricks!==undefined);
      await page.click('[data-filter=audio]');
      assert.equal(await page.$('#generateSound'),null);
      await page.click('#assets [data-path="demo.wav"]',{button:'right'});
      await page.click('[data-edit-sound]');
      await page.waitForSelector('#soundEditor [data-field=bpm]');
      await page.$eval('#soundEditor [data-field=bpm]',n=>n.value='120');
      await page.click('#soundEditor .resourceTools button');
      await page.waitForFunction(()=>document.querySelector('#soundEditor audio')?.duration===16);
      await page.click('#soundEditor footer button');
      await page.waitForFunction(()=>!document.querySelector('#soundEditor'));
      const file=fs.readdirSync(path.join(directory,'public/Media')).find(n=>n.endsWith('.wav'));
      assert.equal(readScore(fs.readFileSync(path.join(directory,'public/Media',file))).bpm,120);
    });
  }finally{await editor.close();}
});

test('旧分镜提示也直接制作完整场景，原创配乐和音效随画面交付',async t=>{
  const directory=temp(t);
  fs.cpSync(new URL('../../starter',import.meta.url),directory,{recursive:true,filter:source=>path.basename(source)!=='.vidbricks'});
  const state=await prepare({directory});
  const {manifest,values,scene:{id}}=state.job;
  const ctx={directory,state,signal:AbortSignal.timeout(30000),invoke:async()=>JSON.stringify({
    objects:[{id:'sky',kind:'rectangle',size:[640,360],link:'sky'},
      {id:'bed',kind:'audio',sound:{kind:'music',bpm:80,beats:4,tracks:[{wave:'triangle',notes:[[0,4,60]]}]}},
      {id:'cue',kind:'audio',anchor:'sky',link:'sky',sound:score('coin')}]
  })};
  const base={id,doc:{manifest,values},settings:{fps:30,width:640,height:360,seconds:3,count:1}};
  const {progress}=await assistant(ctx,{...base,action:'plan',autoSound:true,autoMedia:true,prompt:'先看分镜，晴天'});
  const {next,sounds}=await assistant(ctx,{...base,action:'createShot',run:progress.run,done:0});
  assert.equal(sounds.length,2);
  assert.deepEqual(next.manifest.compositions.find(s=>s.id===id).objects.filter(n=>n.audio).map(n=>n.component),['Music','AgentSfx']);
});
