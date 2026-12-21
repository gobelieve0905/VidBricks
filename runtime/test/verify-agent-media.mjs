// The model is an offline Pi fixture. Every tool result, media frame and validation is real.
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
const optional=process.env.VB_MEDIA_PREVIEWS==='1';
Object.assign(process.env,{VIDBRICKS_HOME:out,VIDBRICKS_SYSTEM_PI:'off',VIDBRICKS_PI:path.join(out,'pi.mjs'),
  PI_CODING_AGENT_DIR:path.join(out,'offline'),npm_config_offline:'true'});
const {withPage}=await import('../../scripts/render/browser.mjs');
const {hotfixStore}=await import('../hotfix.mjs');
const {startEditor}=await import('../editor.mjs');
const directory=path.join(out,'fixture'),executable=path.join(out,'pi.mjs');
fs.cpSync(path.resolve(import.meta.dirname,'../../starter'),directory,{recursive:true});
for(const i of [1,2,3])fs.copyFileSync(path.join(directory,'public/artwork/night.svg'),path.join(directory,'public/item_'+i+'.svg'));
const names=['Style-720 X 1280.webm','Motion.webm'];
for(const [i,name] of names.entries())execFileSync(encoder,['-v','error','-f','lavfi','-i',
  'testsrc2=size='+(i?'320x180':'180x320')+':rate=15:duration=2','-c:v','libvpx','-deadline','realtime',path.join(directory,'public',name)]);
const originals=Object.fromEntries(names.map(name=>[name,hash(fs.readFileSync(path.join(directory,'public',name)))]));
// Do not let discovery fall through to a system Pi even if the fixture fails.
process.env.PATH=out;
if(process.platform==='win32')process.env.APPDATA=out;
fs.writeFileSync(executable,String.raw`
import {createInterface} from 'node:readline';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {setTimeout as wait} from 'node:timers/promises';
if(process.argv.includes('--version')){console.log('1.10.0');process.exit();}
const model={provider:'local',id:'fixture',name:'Preview',input:['text','image']};
const send=m=>console.log(JSON.stringify(m));
const file=name=>new URL('./'+name,import.meta.url);
async function waitForUI(marker){
  for(let i=0;i<450;i++){
    if(fs.existsSync(file(marker)))return;
    await wait(100);
  }
  throw Error('未显示 '+marker);
}
async function author(message,images=[]){
  // Any second prompt, including an extra grading call, fails this transaction.
  fs.writeFileSync(file('one-prompt'),String(process.pid),{flag:'wx'});
  assert.equal(process.env.VIDBRICKS_AUTHOR,'1');
  const extension=process.argv[process.argv.indexOf('--extension')+1];
  const {pathToFileURL}=await import('node:url');
  const register=(await import(pathToFileURL(extension))).default;
  const tools=new Map();
  register({registerTool:t=>tools.set(t.name,t)});
  const signal=AbortSignal.timeout(210000);
  let index=0;
  async function call(toolName,args={},expected){
    const event={toolName,toolCallId:'local-'+(++index)};
    send({...event,type:'tool_execution_start',args});
    assert(tools.has(toolName),toolName);
    let result;
    try{
      result=await tools.get(toolName).execute(event.toolCallId,args,signal,partialResult=>
        send({...event,type:'tool_execution_update',partialResult}));
    }catch(error){
      result={isError:true,content:[{type:'text',text:error.message}]};
    }
    send({...event,type:'tool_execution_end',result,isError:!!result.isError});
    if(expected){
      assert(result.isError,'应报告 '+expected);
      assert.match(result.content[0].text,expected);
    }else assert(!result.isError,toolName+' '+result.content[0].text?.slice(0,400));
    return result;
  }
  const data=r=>JSON.parse(r.content[0].text);
  const task=data(await call('video_task'));
  const files=data(await call('video_task',{section:'assets'}));
  const {settings}=task,refs=files.filter(f=>f.reference);
  assert.deepEqual([settings.width,settings.height,settings.fps,settings.seconds],[1080,1920,30,59]);
  assert.deepEqual(files.filter(f=>f.required).map(f=>f.path),['artwork/sunrise.svg']);
  assert.equal(refs.length,2);
  assert(refs.every(f=>!f.required&&f.kind==='video'));
  assert(message.includes('三个独立的泡泡'));
  const family=files.map(f=>f.path).filter(f=>/^item_\d+\.svg$/.test(f)).sort();
  assert.deepEqual(family,['item_1.svg','item_2.svg','item_3.svg']);
  const optional=process.env.VB_MEDIA_PREVIEWS==='1';
  if(optional){
    assert(refs.every(f=>images[f.image-1]?.data&&f.times.length===8&&f.change.length===7&&f.change.some(Boolean)));
    assert.notEqual(images[refs[0].image-1].data,images[refs[1].image-1].data);
    await waitForUI('thumbnails');
  }else{
    assert.equal(images.length,0);
    assert(refs.every(f=>f.deferred&&!f.image&&!f.times));
  }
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
  // Challenge two independent validators, repairing only the reported fields.
  // No analysis text is supplied. Reference proof must come from actual reads.
  await write({name:'Letter',soundtrack:false,width:640,
    parts:{Badge:[{id:'disc',kind:'image',paths:family,size:[180,180]},{id:'letter',kind:'text',size:[130,150],text:'A'}]},
    editableSets:[{prefix:'bubble-',count:3}],
    objects:[{id:'bg',kind:'image',path:'artwork/sunrise.svg',size:['w','h']},
      {id:'bubble-{i}',part:'Badge',repeat:2,pivot:['w/2','500+260*i'],motion:{x:'180*sin(2*pi*t)',y:'-200*t'}}]});
  await call('video_check',{},/width 必须为 1080/);
  await write({...await read(),width:settings.width});
  await call('video_check',{},/需要 3 个互不嵌套|3 个可编辑主体/);
  const repaired=await read();
  repaired.objects.find(n=>n.part==='Badge').repeat=repaired.editableSets[0].count;
  await write(repaired);
  const check=await call('video_verify');
  assert.equal(check.details.validation.structure,'passed');
  assert(check.content.some(b=>b.type==='image'&&b.mimeType==='image/png'));
  const {assets,frames}=check.details;
  assert(['artwork/sunrise.svg',...family].every(name=>assets.includes(name)));
  assert(frames.length>1);
  const observed=data(await call('video_task',{section:'evidence'}));
  assert.equal(observed.counts.frameErrors,0);
  assert.equal(observed.sources.length,2);
  assert(observed.sources.every(s=>s.frames.length===8&&s.revision===revisions[s.asset]));
  assert.deepEqual(observed.drafts.flatMap(d=>d.frames),[100,101]);
  assert.equal(new Set(observed.drafts.map(d=>d.revision)).size,2);
  fs.writeFileSync(file('verified'),JSON.stringify({revisions,count:assets.length,frames}));
  await waitForUI('saw-check');
  return '已完成字母泡泡动画。'+'已查看 '+observed.counts.frameImages+' 张画面，已抽检 '+frames.length+' 帧。';
}
for await(const line of createInterface({input:process.stdin})){
  const {id,type,message,images}=JSON.parse(line);
  send({type:'response',id,success:true,data:{model,models:[model],disposition:'started'}});
  if(type!=='prompt')continue;
  try{
    const text=await author(message,images);
    send({type:'message_end',message:{role:'assistant',stopReason:'stop',content:[{type:'text',text}]}});
  }catch(error){
    fs.writeFileSync(file('failure'),String(error.stack));
    send({type:'message_end',message:{role:'assistant',stopReason:'error',errorMessage:error.message}});
  }
  send({type:'agent_settled'});
}
`);
const editor=await startEditor({directory,executable,hotfixes:hotfixStore({home:out})});
try{
  await withPage({script:'window.seekFrame=()=>{}',job:{scene:{width:1470,height:810}}},async({page})=>{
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
    await page.waitForFunction(()=>window.vidbricks);
    await page.click('#assistant');
    await page.waitForSelector('#aiModel option[value="local/fixture"]');
    await page.select('#aiModel','local/fixture');
    await page.select('#aiMode','generate');
    await page.click('#aiMore');
    assert.equal(await page.$('#aiSettings'),null);
    assert.equal(await page.$$eval('.aiQuick button',ns=>ns.length),3);
    await page.click('.aiQuick button:nth-child(2)');
    const thumbnails='.chatMedia .withImages input';
    assert.equal(await page.$eval(thumbnails,n=>n.checked),false);
    if(optional)await page.click(thumbnails);
    await page.type('.chatMedia input[type=search]','sunrise');
    const selected='.briefMedia input[value="artwork/sunrise.svg"]';
    await page.click(selected);
    await page.keyboard.press('Escape');
    assert.equal(await page.$eval('.chatOptions',n=>n.hidden),true);
    const chip='.aiChips button[title*="sunrise.svg"]';
    await page.click(chip);
    await page.click('#aiMore');
    await page.click('.aiQuick button:nth-child(2)');
    assert.equal(await page.$eval(selected,n=>n.checked),false);
    await page.click(selected);
    await page.click('#aiPrompt');
    assert(await page.$(chip));
    await page.$eval('#aiPrompt',(n,names)=>{
      n.value=names.map(s=>'参考@【素材 · '+s+'】').join(' ')+' 字母旋出动画，三个独立的泡泡，尺寸1080x1920，时长59s';
      n.dispatchEvent(new Event('input'));
    },names);
    await page.click('#aiRequest');
    // An explicit width, height and duration proceed without a second prompt.
    assert.equal(await page.$('.aiSettingsConflict'),null);
    if(optional){
      await page.waitForFunction(()=>document.querySelector('#viewport .stagePreview.showFrames')?.innerText.includes('参考素材'));
      fs.writeFileSync(path.join(out,'thumbnails'),'');
    }
    const seen=[];
    for(let i=0;i<2;i++){
      const marker=path.join(out,'expect-'+i);
      for(let j=0;j<400&&!fs.existsSync(marker);j++){
        if(fs.existsSync(path.join(out,'failure')))throw Error(fs.readFileSync(path.join(out,'failure'),'utf8'));
        await new Promise(resolve=>setTimeout(resolve,100));
      }
      const name=fs.readFileSync(marker,'utf8');
      await page.waitForFunction(name=>{
        const layer=document.querySelector('#viewport .stagePreview.showFrames');
        return layer?.innerText.includes('正在查看素材或局部')&&layer.innerText.includes(name);
      },{},name);
      seen.push(name);
      fs.writeFileSync(path.join(out,'saw-'+i),'');
    }
    assert.deepEqual(seen.sort(),[...names].sort());
    const revisions=[];
    for(const [i,channel] of [0,2].entries()){
      await page.waitForFunction(channel=>{
        const layer=document.querySelector('#viewport .stagePreview.showFrames');
        if(!layer?.innerText.includes('工作稿 · 未验收'))return false;
        const c=layer.querySelector('canvas'),pixel=c.getContext('2d').getImageData(c.width>>1,c.height>>1,1,1).data;
        return pixel[channel]===255&&pixel[2-channel]===0;
      },{timeout:process.env.VB_LONG_TEST?150000:30000},channel);
      revisions.push(await page.$eval('.stagePreviewBar span',n=>n.title.split(' · ')[0]));
      assert.equal(await page.$eval('#currentFrame',n=>n.max),'89');
      assert(!await page.evaluate(()=>document.querySelector('#aiAccept')?.getClientRects().length));
      fs.writeFileSync(path.join(out,'viewed-'+i),'');
    }
    assert.notEqual(revisions[0],revisions[1]);
    try{await page.waitForFunction(()=>document.querySelector('#viewport .stagePreview.showFrames')?.innerText.includes('抽检画面'),{timeout:process.env.VB_LONG_TEST?150000:30000});}
    catch(error){console.error(await page.$eval('#aiSheet',n=>n.innerText.slice(-900)));throw error;}
    assert(await page.$eval('.stagePreview canvas',c=>c.width>0&&c.width<c.height&&c.getContext('2d').getImageData(0,0,1,1).data[3]>0));
    assert.equal(await page.$eval('#currentFrame',n=>n.max),'89');
    await page.click('.stagePreview button');
    assert(!await page.$('.stagePreview.showFrames'));
    await page.click('.stagePreview button');
    assert(await page.$('.stagePreview.showFrames'));
    fs.writeFileSync(path.join(out,'saw-check'),'');
    try{await page.waitForSelector('#aiAccept',{visible:true,timeout:process.env.VB_LONG_TEST?160000:30000});}
    catch(error){console.error(await page.$eval('#aiSheet',n=>n.innerText.slice(-600)));throw error;}
    await page.waitForFunction(()=>!document.querySelector('.chatRow .running'));
    assert(!await page.$('.stagePreview'));
    await page.waitForSelector('.aiLog article .aiTrace + .aiAnswer');
    assert.equal(await page.$eval('.aiLog .aiTrace',n=>n.open),false);
    assert.match(await page.$eval('.aiLog .aiAnswer',n=>n.innerText),/已完成字母泡泡动画/);
    await page.click('.aiLog .aiTrace summary');
    assert.match(await page.$eval('.aiLog .aiTrace',n=>n.innerText),/我会把字母和泡泡分层/);
    const {revisions:actual,count:verifiedCount}=JSON.parse(fs.readFileSync(path.join(out,'verified'),'utf8'));
    assert.deepEqual(actual,originals);
    assert((await page.$eval('.aiLog .aiTrace',n=>n.innerText)).includes('已绑定 '+verifiedCount+' 份项目素材'));
    assert.equal(await page.$('footer .aiTrace'),null);
    assert(!await page.$eval('#aiSheet',n=>n.textContent.includes('private fixture')));
    const frameMax=()=>page.$eval('#currentFrame',n=>n.max);
    assert.equal(await frameMax(),'1769');
    await page.click('#end');
    assert.equal(await page.$eval('#currentFrame',n=>n.value),'1769');
    assert.equal(await page.$$eval('#art [data-layer]',ns=>ns.length),7);
    await page.click('#aiBefore');assert.equal(await frameMax(),'89');
    await page.click('#aiAfter');assert.equal(await frameMax(),'1769');
    const history=JSON.parse(fs.readFileSync(path.join(directory,'.vidbricks/conversation/history.json')));
    const {metrics}=history.at(-1);
    assert.equal(await page.evaluate(()=>window.recoveredPoll),true);
    assert(!history.at(-1).retried);
    assert.equal(metrics.calls,1);
    assert.equal(metrics.evidence.frameImages,18);
    assert.equal(metrics.evidence.frameErrors,0);
    assert.equal(metrics.evidence.initialImages>0,optional);
    assert.equal(metrics.evidence.toolErrors,2);
    assert(!metrics.breakdown.some(row=>row.stage==='audit'));
    if(process.env.VB_LONG_TEST)assert(history.at(-1).durationMs>=110000);
    assert(!JSON.stringify(history).includes('private fixture'));
    const versions=await page.evaluate(()=>window.videoVersions);
    if(optional)assert(versions.length>=4&&versions.every(status=>status===200),'抽帧前后都应核对内容版本 '+versions);
    else assert.deepEqual(versions,[],'默认不启动浏览器预抽帧');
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
    await page.waitForSelector('.aiLog article .aiTrace + .aiAnswer');
    assert.equal(await page.$eval('.aiLog .aiTrace',n=>n.open),false);
    assert.match(await page.$eval('.aiLog .aiAnswer',n=>n.innerText),/已完成字母泡泡动画/);
    assert.match(await page.$eval('.aiLog .aiTrace',n=>n.textContent),/已抽检/);

    console.log(optional?'PASS optional thumbnails':'PASS default, no thumbnails','single session, two unchecked pixel revisions, two referenced videos, 16 samples, corrected width and missing subject, portrait preview, 1770 frames, apply and undo');
  });
}catch(error){
  if(fs.existsSync(path.join(out,'failure')))console.error(fs.readFileSync(path.join(out,'failure'),'utf8'));
  throw error;
}finally{await editor.close();}
}finally{fs.rmSync(out,{recursive:true,force:true});}
