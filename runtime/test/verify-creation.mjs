import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {exercise,products,root} from './design-fixture.mjs';
import {prepare,still} from '../host.mjs';

const existing=process.argv[2];
await exercise('creation',path.join(root,'starter'),async({out,directory,report,page,openAI,send,set,shot,edit,seek,ready,save})=>{
  await openAI('generate');
  if(!existing) {
    const images=products(out);
    await (await page.$('#briefFiles')).uploadFile(...images);
    await page.waitForFunction(()=>document.querySelectorAll('.aiChips button').length===3);
    await page.click('#aiMore');await page.click('.aiQuick button:nth-child(2)');
    for(const image of images)await page.click('.briefMedia input[value$="'+path.basename(image)+'"]');
    await page.click('#aiPrompt');
    await shot('brief');
    await set('#aiPrompt','尺寸360x640，总时长15秒，3 个镜头，给 NAMI 气泡水做竖屏短广告，清爽的夏日，淡色底，深色字。只出现这三个口味。第一镜头柚子 3 秒，第二镜头青提 7 秒，结尾蜜桃 5 秒。每镜头给一个简短中文标题和一句副标题，保留英文品牌 NAMI，每镜头不同口味和音效。只在结尾出现价格「¥69」和按钮「去尝鲜」。');
    await page.click('#aiRequest');await page.click('.aiSettingsConflict .primary');
    await page.waitForSelector('#aiAccept',{visible:true,timeout:180000});
    assert.equal(await page.$('.shotCard'),null);
  }else{
    await page.waitForSelector('#continueCreation',{visible:true});
    await page.click('#continueCreation');
    await page.waitForSelector('#aiAccept',{visible:true,timeout:90000});
  }
  await shot('samples');
  await page.click('#aiAccept');await ready();
  assert.equal(await page.$eval('#currentFrame',n=>n.max),'449');
  await page.click('#undo');await ready();
  assert.equal(await page.$eval('#currentFrame',n=>n.max),'89');
  await page.click('#redo');await ready();
  await seek(380);await shot('last');
  const selectText=async text=>{
    const id=await page.$$eval('#art [data-layer]',(nodes,value)=>
      nodes.find(n=>n.textContent.trim()===value)?.dataset.layer,text);
    assert.ok(id,'找不到可独立编辑的文字 '+text);
    await page.click('#hits [data-hit="'+id+'"]:not(.outline)');
  };
  await selectText('¥69');await edit('¥129');
  await selectText('去尝鲜');await openAI();
  await send('仅把结尾行动按钮文案改成「马上尝鲜」，不动价格、品牌或其他属性。');
  await shot('revise');await page.click('#aiAccept');await ready();
  await save();await page.reload();await ready();await seek(380);
  report.ending=await page.$$eval('#art [data-layer]',nodes=>nodes.map(n=>n.textContent.trim()));
  assert(report.ending.includes('¥129'));assert(report.ending.includes('马上尝鲜'));
  await shot('reopened');
  const snapshot=await prepare({directory,mode:'export'});
  const scene=snapshot.job.manifest.compositions[0];
  report.layers=scene.objects.length;
  report.timing=scene.shots;
  report.media=scene.objects.map(n=>n.content?.asset?.default).filter(file=>file&&/柚子|青提|蜜桃/.test(file));
  assert.equal(new Set(report.media).size,3);
  assert.equal(scene.shots[0].to,90);
  for(const f of [39,170,380])fs.writeFileSync(path.join(out,f+'.png'),await still(snapshot,f));
  await page.click('#export');await page.click('#render');
  await page.waitForFunction(()=>['重试','再次导出'].includes(document.querySelector('#render').textContent),{timeout:250000});
  console.log(await page.$eval('#delivery output',n=>n.textContent));
  assert.equal(await page.$eval('#render',n=>n.textContent),'再次导出');
  const folder=path.join(directory,'exports');
  const output=path.join(folder,fs.readdirSync(folder).find(n=>n.endsWith('.mp4')));
  const probe=JSON.parse(execFileSync('ffprobe',['-v','error','-show_entries','stream=codec_name,duration,nb_frames,width,height','-of','json',output]));
  report.streams=probe.streams;
  assert.equal(probe.streams[0].nb_frames,'450');assert.equal(probe.streams[1].codec_name,'aac');
  const audio=execFileSync('ffmpeg',['-v','error','-i',output,'-f','s16le','-'],{maxBuffer:4096000});
  assert(audio.some(b=>b));report.output=output;
},existing);
