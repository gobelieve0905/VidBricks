// Real decoding, observation and revision evidence. Only the client is scripted.
import {copyStarter} from '../../test/starter-fixture.mjs';
import {installAuthor} from './offline-author.mjs';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {hash} from '../../src/files.mjs';
import {windowsEncoder} from '../../scripts/render/prepare.mjs';
const encoder=process.platform==='win32'?windowsEncoder().executable:'ffmpeg';
const out=fs.mkdtempSync(path.join(os.tmpdir(),'vb-media-agent-'));
try{
delete process.env.VIDBRICKS_AGENT;
Object.assign(process.env,{VIDBRICKS_HOME:out,VIDBRICKS_SYSTEM_PI:'off',VIDBRICKS_PI:path.join(out,'pi.mjs'),
  PI_CODING_AGENT_DIR:path.join(out,'offline'),npm_config_offline:'true'});
const {withPage}=await import('../../scripts/render/browser.mjs');
const {hotfixStore}=await import('../hotfix.mjs');
const {startEditor}=await import('../editor.mjs');
const directory=path.join(out,'fixture'),executable=path.join(out,'pi.mjs');
copyStarter(directory);
for(const i of [1,2,3])fs.copyFileSync(path.join(directory,'public/artwork/night.svg'),path.join(directory,'public/item_'+i+'.svg'));
const names=['Style-720 X 1280.webm','Motion.webm'];
for(const [i,name] of names.entries())execFileSync(encoder,['-v','error','-f','lavfi','-i',
  'testsrc2=size='+(i?'320x180':'180x320')+':rate=15:duration=2','-c:v','libvpx','-deadline','realtime',path.join(directory,'public',name)]);
const originals=Object.fromEntries(names.map(name=>[name,hash(fs.readFileSync(path.join(directory,'public',name)))]));
installAuthor(executable,async({call:invoke,prompt:message,images,send})=>{
  const file=name=>new URL('./'+name,import.meta.url);
  const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  async function waitForUI(marker){
    const until=Date.now()+90000;
    while(!fs.existsSync(file(marker))){
      if(Date.now()>=until)throw Error(marker);
      await wait(75);
    }
  }
  fs.writeFileSync(file('one-prompt'),String(process.pid),{flag:'wx'});
  async function call(name,args={}){
    const result=await invoke(name,args);
    assert(!result.isError,name+' '+result.content[0]?.text?.slice(0,400));
    return result;
  }
  const data=r=>JSON.parse(r.content[0].text);
  const task=data(await call('video_task'));
  const files=data(await call('video_task',{section:'assets'}));
  const {settings}=task,refs=files.filter(f=>f.reference);
  assert.deepEqual([settings.width,settings.height,settings.fps,settings.seconds],[1080,1920,30,59]);
  assert.deepEqual(files.filter(f=>f.required).map(f=>f.path),['artwork/sunrise.svg']);
  assert.equal(refs.length,2);
  const states=Object.fromEntries(task.mediaBindings.map(row=>[row.path,row]));
  assert.equal(states['artwork/sunrise.svg'].userRequired,true);
  assert.equal(states['artwork/night.svg'].purpose,'excluded');
  assert.equal(states['Style-720 X 1280.webm'].purpose,'reference-only');
  assert.equal(states['Motion.webm'].purpose,'reference');
  for(const row of Object.values(states)){
    assert.equal(row.source,'user');
    assert.ok(row.version);
    assert.equal(files.find(f=>f.path===row.path).version,row.version);
  }
  assert(message.includes('"purpose":"reference-only"')&&message.includes('"purpose":"excluded"'));
  assert(refs.every(f=>!f.required&&f.kind==='video'));
  assert(message.includes('三个独立的泡泡'));
  const family=files.map(f=>f.path).filter(f=>/^item_\d+\.svg$/.test(f)).sort();
  assert.deepEqual(family,['item_1.svg','item_2.svg','item_3.svg']);
  assert.equal(images.length,0);
  send({type:'message_update',assistantMessageEvent:{type:'thinking_delta',delta:'private fixture'}});
  send({type:'message_end',message:{role:'assistant',stopReason:'toolUse',content:[{type:'thinking',thinking:'private fixture'},{type:'text',text:'我会把字母和泡泡分层，方便单独修改。'}]}});
  const revisions={};
  for(const [i,f] of refs.entries()){
    const frames=i?[0,4,9,13,17,21,23,27]:[1,3,7,10,14,18,22,28];
    const {details,content}=await call('video_pick',{source:f.path,frames});
    assert.deepEqual(details.frames.map(row=>row.frame),frames);
    assert.equal(details.asset,f.path);
    assert.deepEqual([details.width,details.height],f.path.startsWith('Style')?[180,320]:[320,180]);
    const pixels=content.filter(b=>b.type==='image').map(b=>b.data);
    assert.equal(pixels.length,8);
    assert(new Set(pixels).size>1,'需要原片运动画面');
    revisions[f.path]=details.revision;
    fs.writeFileSync(file('expect-'+i),f.path);
    await waitForUI('saw-'+i);
  }
  if(process.env.VB_LONG_TEST)await wait(110000);
  const write=program=>call('video_write',{path:'scene.json',content:JSON.stringify(program)});
  const read=async()=>data(await call('video_read',{path:'scene.json'}));
  for(const [i,tint] of ['#ff0000','#0000ff'].entries()){
    await write({objects:[{id:'fill',kind:'rectangle',size:['w','h'],props:{tint,radius:0}}]});
    const shot=await call('video_frames',{frames:[100+i],maxEdge:240});
    assert.equal(shot.details.frames[0].frame,100+i);
    await waitForUI('viewed-'+i);
  }
  // A broken file must not replace the current valid draft.
  const invalid=await invoke('video_write',{path:'scene.json',content:'{"objects":['});
  assert(invalid.isError);
  assert.equal((await read()).objects[0].props.tint,'#0000ff');
  const partial=await write({name:'Letter',soundtrack:false,width:settings.width,
    parts:{Badge:[{id:'disc',kind:'image',paths:family,size:[180,180]},{id:'letter',kind:'text',size:[130,150],text:'A'}]},
    editableSets:[{prefix:'bubble-',count:3}],
    objects:[{id:'bg',kind:'image',path:'artwork/sunrise.svg',size:['w','h']},
      {id:'bubble-{i}',part:'Badge',repeat:2,pivot:['w/2','500+260*i'],motion:{x:'180*sin(2*pi*t)',y:'-200*t'}}]});
  assert.match(partial.details.pending,/需要 3 个互不嵌套|3 个可编辑主体|editableSets|bubble-/);
  const repaired=await read();
  repaired.objects.find(n=>n.part==='Badge').repeat=repaired.editableSets[0].count;
  await write(repaired);
  // Render the repaired revision before verification, not just the two
  // earlier solid-colour drafts. Require the actual first frame.
  const first=await call('video_frames',{frames:[0],maxEdge:240});
  assert.equal(first.details.frames[0].frame,0);
  assert(first.content.some(block=>block.type==='image'));
  const check=await call('video_verify');
  assert(check.content.some(b=>b.type==='image'&&b.mimeType==='image/png'));
  const observed=data(await call('video_task',{section:'evidence'}));
  assert.equal(observed.counts.frameErrors,0);
  assert.equal(observed.sources.length,2);
  assert(observed.sources.every(s=>s.frames.length===8&&s.revision===revisions[s.asset]));
  assert.deepEqual(observed.drafts.flatMap(d=>d.frames),[100,101,0]);
  assert.equal(new Set(observed.drafts.map(d=>d.revision)).size,3);
  return '已完成字母泡泡动画';
});
const editor=await startEditor({directory,executable,hotfixes:hotfixStore({home:out})});
try{
  await withPage({script:'window.seekFrame=()=>{}',job:{scene:{width:1470,height:810}}},async({page})=>{
    page.setDefaultTimeout(60000);
    page.on('dialog',dialog=>dialog.accept());
    page.on('pageerror',err=>console.error(err.message));
    await page.evaluateOnNewDocument(()=>{
      window.videoVersions=[];
      let firstPoll;
      const original=window.fetch;
      window.fetch=async(url,opts)=>{
        const response=await original(url,opts);
        if(String(url).startsWith('/video-version/assets/'))window.videoVersions.push(response.status);
        if(url==='/ai-job'&&window.recoveredPoll===undefined){
          if(!firstPoll){firstPoll=opts.body;throw TypeError('lost response');}
          // The next poll should use the same job and cursor. Creating the
          // candidate later is a distinct host operation with its own job.
          window.recoveredPoll=!!JSON.parse(opts.body).job&&opts.body===firstPoll;
        }
        return response;
      };
    });
    await page.goto(editor.url);
    for(const name of fs.readdirSync(path.join(directory,'public')).filter(name=>name.endsWith('.svg'))){
      const bytes=fs.readFileSync(path.join(directory,'public',name));
      await page.evaluate(async(name,base64)=>{
        const image=new Image();
        image.src='data:image/svg+xml;base64,'+base64;
        try{await image.decode();}catch(error){throw Error(name+' 原件解码失败 '+error);}
      },name,bytes.toString('base64'));
    }
    await page.waitForFunction(()=>window.vidbricks);
    await page.click('#assistant');
    await page.waitForSelector('#agentPicker option[value="pi"]');
    await page.select('#agentPicker','pi');
    await page.select('#aiMode','generate');
    await page.click('#aiMore');
    assert.equal(await page.$('#aiSettings'),null);
    assert.deepEqual(await page.$$eval('.aiQuick button',buttons=>buttons
      .filter(b=>b.getClientRects().length&&!b.disabled).map(b=>b.ariaLabel)),
      ['附加图片到消息','从素材库添加','导入工程素材','附加当前帧','版本历史']);
    assert.equal(await page.$eval('#aiAttachImage',b=>b===document.activeElement),true);
    assert.equal(await page.$eval('#aiLocalUndo',b=>b.hidden),true,'初次打开时没有可撤回的操作');
    await page.click('#aiAttachMedia');
    await page.type('.chatMedia input[type=search]','sunrise');
    const selected='.briefMedia input[value="artwork/sunrise.svg"]';
    await page.click(selected);
    await page.keyboard.press('Escape');
    assert.equal(await page.$eval('.chatOptions',n=>n.hidden),true);
    const chip='.aiChips button[title*="sunrise.svg"]';
    await page.click(chip);
    await page.click('#aiMore');
    await page.click('#aiAttachMedia');
    assert.equal(await page.$eval(selected,n=>n.checked),false);
    await page.click(selected);
    await page.click('#aiPrompt');
    assert(await page.$(chip));
    await page.$eval('#aiPrompt',(n,names)=>{
      n.dispatchEvent(new CustomEvent('resources',{detail:names.map(key=>({type:'asset',key}))}));
      n.value+=' 字母旋出动画，三个独立的泡泡，尺寸1080x1920，时长59s';
      n.dispatchEvent(new Event('input'));
    },[...names,'artwork/night.svg']);
    await page.select('.aiChips [data-media-purpose="Style-720 X 1280.webm"]','reference-only');
    await page.select('.aiChips [data-media-purpose="artwork/night.svg"]','excluded');
    await page.click('#aiRequest');
    // An explicit width, height and duration proceed without a second prompt.
    assert.equal(await page.$('.aiSettingsConflict'),null);
    const seen=[];
    for(let i=0;i<2;i++){
      const marker=path.join(out,'expect-'+i);
      for(let j=0;j<1200&&!fs.existsSync(marker);j++){
        if(j%25===24&&!await page.$eval('#aiMode',n=>n.disabled))
          throw Error(await page.$eval('#aiSheet',n=>n.innerText.slice(-1200)));
        if(fs.existsSync(executable+'.log'))throw Error(fs.readFileSync(executable+'.log','utf8'));
        await new Promise(resolve=>setTimeout(resolve,100));
      }
      const name=fs.readFileSync(marker,'utf8');
      await page.waitForFunction(name=>{
        const layer=document.querySelector('#viewport .stagePreview.showFrames');
        return layer?.innerText.includes('查看素材')&&layer.innerText.includes(name);
      },{},name);
      seen.push(name);
      fs.writeFileSync(path.join(out,'saw-'+i),'');
    }
    assert.deepEqual(seen.sort(),[...names].sort());

    for(const [i,channel] of [0,2].entries()){
      await page.waitForFunction(channel=>{
        const layer=document.querySelector('#viewport .stagePreview.showFrames');
        if(!layer?.innerText.includes('工作稿'))return false;
        const c=layer.querySelector('canvas'),pixel=c.getContext('2d').getImageData(c.width>>1,c.height>>1,1,1).data;
        return pixel[channel]===255&&pixel[2-channel]===0;
      },{timeout:process.env.VB_LONG_TEST?240000:90000},channel);

      assert.equal(await page.$eval('#currentFrame',n=>n.max),'89');
      assert(!await page.evaluate(()=>document.querySelector('#aiAccept')?.getClientRects().length));
      fs.writeFileSync(path.join(out,'viewed-'+i),'');
    }
    await page.waitForFunction(()=>!document.querySelector('#aiMode').disabled,{timeout:240000});
    if(fs.existsSync(executable+'.log'))throw Error(fs.readFileSync(executable+'.log','utf8'));
    const frameMax=()=>page.$eval('#currentFrame',n=>n.max);
    assert.equal(await frameMax(),'1769');
    assert.equal(await page.evaluate(()=>window.recoveredPoll),true);
    assert.deepEqual(await page.evaluate(()=>window.videoVersions),[],'素材取帧由原生客户端决定');
    assert(!await page.$eval('#aiSheet',n=>n.textContent.includes('private fixture')));
    assert.match(await page.$eval('.aiLog',n=>n.textContent),/已完成字母泡泡动画/);
    for(const name of names)assert.equal(hash(fs.readFileSync(path.join(directory,'public',name))),originals[name]);
    await page.click('#aiAccept');
    await page.waitForFunction(()=>!document.querySelector('#undo').disabled&&window.vidbricks.playback().duration===1770);
    assert.equal(await frameMax(),'1769');
    const children=await page.evaluate(()=>window.vidbricks.composition().objects.map(o=>[o.id,o.parentId,o.content?.asset?.default]));
    for(let i=0;i<3;i++){
      const id='bubble-'+i;
      assert.deepEqual(children.find(([key])=>key===id+':disc'),[id+':disc',id,'item_'+(i+1)+'.svg']);
      assert.equal(children.find(([key])=>key===id+':letter')?.[1],id);
    }
    await page.click('#undo');assert.equal(await frameMax(),'89');
    assert(!fs.existsSync(path.join(directory,'scene.json')));
    await page.reload();
    await page.waitForFunction(()=>window.vidbricks);
    await page.click('#assistant');
    await page.waitForFunction(()=>document.querySelector('.aiLog')?.innerText.includes('已完成字母泡泡动画'));
    console.log('PASS · native media selection, original frames, revisions, repair, 59 s preview, undo and history');
  });
}catch(error){
  if(fs.existsSync(executable+'.log'))console.error(fs.readFileSync(executable+'.log','utf8'));
  throw error;
}finally{await editor.close();}
}finally{fs.rmSync(out,{recursive:true,force:true});}
