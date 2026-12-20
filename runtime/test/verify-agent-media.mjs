// Exercise actual video sampling, generation retries, preview, apply and undo on a throwaway project.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {windowsEncoder} from '../../scripts/render/prepare.mjs';
const encoder=process.platform==='win32'?windowsEncoder().executable:'ffmpeg';
const out=fs.mkdtempSync(path.join(os.tmpdir(),'vb-media-agent-'));
try{
process.env.VIDBRICKS_HOME=out;
const {withPage}=await import('../../scripts/render/browser.mjs');
const {hotfixStore}=await import('../hotfix.mjs');
const {startEditor}=await import('../editor.mjs');
const directory=path.join(out,'fixture'),executable=path.join(out,'pi.mjs');
fs.cpSync(path.resolve(import.meta.dirname,'../../starter'),directory,{recursive:true});
for(const i of [1,2,3])fs.copyFileSync(path.join(directory,'public/artwork/night.svg'),path.join(directory,'public/item_'+i+'.svg'));
const names=['Style-720 X 1280.webm','Motion.webm'];
for(const [i,name] of names.entries())execFileSync(encoder,['-v','error','-f','lavfi','-i',
  'testsrc2=size='+(i?'320x180':'180x320')+':rate=15:duration=2','-c:v','libvpx','-deadline','realtime',path.join(directory,'public',name)]);
fs.writeFileSync(executable,String.raw`
import {createInterface} from 'node:readline';
import fs from 'node:fs';
if(process.argv.includes('--version')){console.log('1.10.0');process.exit();}
const model={provider:'local',id:'fixture',name:'Preview',input:['text','image']};
const send=m=>console.log(JSON.stringify(m));
for await(const line of createInterface({input:process.stdin})){
  const {id,type,message,images}=JSON.parse(line);
  send({type:'response',id,success:true,data:{model,models:[model],disposition:'started'}});
  if(type!=='prompt')continue;
  if(message.startsWith('验收生成视频')){
    if(images.length!==3||images.at(-1).mimeType!=='image/png')throw Error('missing review sheet');
    await new Promise(resolve=>setTimeout(resolve,1800));
    const review=JSON.parse(message.split('\n').at(-1));
    if(!review.layers.some(([id,parent,,asset])=>id==='bubble-1:disc'&&parent==='bubble-1'&&asset==='item_2.svg'))throw Error('missing independent media binding');
    const verdict=review.layers.filter(([id])=>/^bubble-\d+:disc$/.test(id)).length===3?{pass:true}:{pass:false,objective:true,requirement:'三个独立的泡泡',frame:review.report.frames[0],issues:['需要三个独立主体']};
    if(verdict.pass){
      const assets=review.report.assets;
      if(!['artwork/sunrise.svg','item_1.svg','item_2.svg','item_3.svg'].every(name=>assets.includes(name)))throw Error('missing picture asset');
      fs.writeFileSync(new URL('./verified-count',import.meta.url),String(assets.length));
    }
    send({type:'message_end',message:{role:'assistant',stopReason:'stop',content:[{type:'text',text:JSON.stringify(verdict)}]}});
    send({type:'agent_settled'});continue;
  }
  const body=JSON.parse(message.split('\n').find(s=>s.startsWith('{"brief":')));
  const refs=body.files.filter(f=>f.reference);
  if(body.files.filter(f=>f.required).map(f=>f.path).join()!=='artwork/sunrise.svg'||refs.some(f=>f.required))throw Error('wrong media requirements');
  const retrying=message.includes('width 必须为 1080')||message.includes('需要三个独立主体');
  const family=retrying?JSON.parse(fs.readFileSync('scene.json','utf8')).parts.Badge[0].paths:body.mediaFamilies[0];
  if(family?.join()!=='item_1.svg,item_2.svg,item_3.svg')throw Error('missing family');
  if(images?.length!==(message.includes('需要三个独立主体')?3:2)||images[0].data===images[1].data||refs.length!==2||refs.some(r=>r.times.length!==8||r.change.length!==7||!r.change.some(Boolean)))
    throw Error('missing sampled motion');
  send({type:'message_update',assistantMessageEvent:{type:'thinking_delta',delta:'private fixture'}});
  if(process.env.VB_LONG_TEST&&!message.includes('width 必须为 1080')&&!message.includes('需要三个独立主体'))await new Promise(r=>setTimeout(r,110000));
  send({type:'message_end',message:{role:'assistant',stopReason:'toolUse',content:[{type:'thinking',thinking:'private fixture'},{type:'text',text:'我会把字母和泡泡分层，方便单独修改。'}]}});
  const fix=message.includes('需要三个独立主体');
  const retry=message.includes('width 必须为 1080')||fix;
  const program={name:'Letter',soundtrack:false,width:retry?1080:640,
    references:refs.map(({path})=>({path,composition:'双区布局',motion:'环绕',rhythm:'2s'})),
    parts:{Badge:[{id:'disc',kind:'image',paths:family,size:[180,180]},{id:'letter',kind:'text',size:[130,150],text:'A'}]},
    editableSets:[{prefix:'bubble-',count:fix?3:2}],
    objects:[{id:'bg',kind:'image',path:'artwork/sunrise.svg',size:['w','h']},
      {id:'bubble-{i}',part:'Badge',repeat:fix?3:2,pivot:['w/2','500+260*i'],motion:{x:'180*sin(2*pi*t)',y:'-200*t'}}]};
  if(!retry){
    for(const [i,tint] of ['#ff0000','#0000ff'].entries()){
      fs.writeFileSync('scene.json',JSON.stringify({objects:[{id:'fill',kind:'rectangle',size:['w','h'],props:{tint,radius:0}}]}));
      send({type:'tool_execution_end',toolName:i?'edit':'video_write',isError:false,
        result:{content:[{text:JSON.stringify({written:['scene.json'],revision:tint})}]}});
      send({type:'tool_execution_end',toolName:'video_check',isError:true,
        result:{content:[{text:JSON.stringify({code:'CONTROL_UNCHANGED',object:'fill',field:'radius',frame:105,reason:'unchanged'})}]}});
      const done=new URL('./viewed-'+i,import.meta.url);
      for(let j=0;j<400&&!fs.existsSync(done);j++)await new Promise(resolve=>setTimeout(resolve,100));
      if(!fs.existsSync(done))throw Error('draft was not shown');
    }
  }
  fs.writeFileSync('scene.json',JSON.stringify(program));
  send({type:'tool_execution_end',toolName:'video_write',isError:false,result:{content:[{text:JSON.stringify({written:['scene.json']})}]}});
  send({type:'message_end',message:{role:'assistant',stopReason:'stop',content:[{type:'text',text:'已完成字母泡泡动画。'}]}});
  send({type:'agent_settled'});
}
`);
const editor=await startEditor({directory,executable,hotfixes:hotfixStore({home:out})});
try{
  await withPage({script:'window.seekFrame=()=>{}',job:{scene:{width:1470,height:810}}},async({page})=>{
    page.on('pageerror',err=>console.error(err.message));
    await page.evaluateOnNewDocument(()=>{
      window.videoVersions=[];
      const original=window.fetch;
      let lost=false;
      window.fetch=async(url,opts)=>{
        const response=await original(url,opts);
        if(String(url).startsWith('/video-version/assets/'))window.videoVersions.push(response.status);
        if(url==='/ai-job'&&!lost){lost=true;throw TypeError('lost response');}
        return response;
      };
    });
    await page.goto(editor.url);
    await page.waitForFunction(()=>window.vidbricks);
    await page.click('#assistant');
    await page.waitForSelector('#aiModel option[value="local/fixture"]');
    await page.select('#aiMode','generate');
    await page.click('#aiMore');
    assert.equal(await page.$('#aiSettings'),null);
    assert.equal(await page.$$eval('.aiQuick button',ns=>ns.length),3);
    await page.click('.aiQuick button:nth-child(2)');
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
    await page.waitForFunction(()=>document.querySelector('#viewport .stagePreview.showFrames')?.innerText.includes('参考素材'));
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
    try{await page.waitForSelector('#aiAccept',{visible:true,timeout:process.env.VB_LONG_TEST?160000:30000});}
    catch(error){console.error(await page.$eval('#aiSheet',n=>n.innerText.slice(-600)));throw error;}
    await page.waitForFunction(()=>!document.querySelector('.chatRow .running'));
    assert(!await page.$('.stagePreview'));
    await page.waitForSelector('.aiLog article .aiTrace + .aiAnswer');
    assert.equal(await page.$eval('.aiLog .aiTrace',n=>n.open),false);
    assert.match(await page.$eval('.aiLog .aiAnswer',n=>n.innerText),/已完成字母泡泡动画/);
    await page.click('.aiLog .aiTrace summary');
    assert.match(await page.$eval('.aiLog .aiTrace',n=>n.innerText),/我会把字母和泡泡分层/);
    const verifiedCount=fs.readFileSync(path.join(out,'verified-count'),'utf8');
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
    assert(history.at(-1).retried);
    if(process.env.VB_LONG_TEST)assert(history.at(-1).durationMs>=110000);
    assert(!JSON.stringify(history).includes('private fixture'));
    const versions=await page.evaluate(()=>window.videoVersions);
    assert(versions.length>=4&&versions.every(status=>status===200),'抽帧前后都应核对内容版本 '+versions);
    await page.click('#aiAccept');
    await page.waitForFunction(()=>!document.querySelector('#undo').disabled&&window.vidbricks.playback().duration===1770);
    assert.equal(await frameMax(),'1769');
    await page.click('#undo');assert.equal(await frameMax(),'89');
    assert(!fs.existsSync(path.join(directory,'scene.json')));
    await page.reload();
    await page.waitForFunction(()=>window.vidbricks);
    await page.click('#assistant');
    await page.waitForSelector('.aiLog article .aiTrace + .aiAnswer');
    assert.equal(await page.$eval('.aiLog .aiTrace',n=>n.open),false);
    assert.match(await page.$eval('.aiLog .aiAnswer',n=>n.innerText),/已完成字母泡泡动画/);
    assert.match(await page.$eval('.aiLog .aiTrace',n=>n.textContent),/已抽检/);

    console.log('PASS two unchecked pixel revisions, two referenced videos, 16 samples, corrected width and missing subject, portrait preview, 1770 frames, apply and undo');
  });
}finally{await editor.close();}
}finally{fs.rmSync(out,{recursive:true,force:true});}
