import path from 'node:path';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {exercise,products} from './design-fixture.mjs';
import {prepare,editionSnapshot,still} from '../host.mjs';
import {validateProject} from '../src/contract.mjs';
import {production} from '../src/editions.mjs';
import {contentValue} from '../../src/content.mjs';
import {mixAudio} from '../audio.mjs';

await exercise('locales',process.argv[2],async({out,directory,page,report,set,seek,shot,ready,save,model,edit})=>{
  const original=await prepare({directory}),id=original.job.scene.id;
  const source=original.job.manifest.compositions[0];
  const target=role=>source.objects.findLast(n=>n.role===role).id;
  const button=target('button'),photo=target('product'),body=target('body');
  const tr=key=>'#copyTable [data-key="'+key+'"]';
  const open=async()=>{await page.click('#production');await page.click('[data-page=locale]');};
  const close=async()=>{await page.click('#editEdition');await ready();};
  const pick=key=>page.click('[data-edition="'+key+'"]');
  const translate=async()=>{
    await model('#aiModel');await set('[data-field=tone]','极短广告语，英文标题最多12字母，说明最多22字母，行动按钮最多8字母，日文各句尽量短。');
    await page.click('#translateCopy');
    await page.waitForFunction(()=>!document.querySelector('#productionSheet .dialogBody').inert,{timeout:180000});
    const status=await page.$eval('.copyState',n=>n.textContent);
    assert.match(status,/待确认/);
    return status;
  };
  const voice=path.join(out,'日本語.wav'),long=path.join(out,'長い音声.wav');
  const file=path.join(out,'speech.aiff');
  execFileSync('/usr/bin/say',['-v','Kyoko','-o',file,'ゆずの香りで、夏がはじまる。マスカット、そしてもも。ナミのソーダで、爽やかなひととき。']);
  for(const name of [voice,long])execFileSync('ffmpeg',['-v','error','-i',file,...(name===long?['-af','apad=whole_dur=19','-t','19']:[]),'-ar','48000',name]);
  const image=products(out,'ja')[2];
  await seek(380);await open();
  await set('#languageNames','简体中文，English，日本語');await page.click('#addLocales');
  const keys=await page.$$eval('[data-edition]',items=>items.slice(1).map(n=>n.dataset.edition));
  assert.equal(keys.length,3);
  report.rows=await page.$$eval('#copyTable tbody tr',items=>items.length);
  assert(report.rows>14);
  await pick(keys[1]);report.english=await translate();
  await set(tr(button)+' textarea','Get yours');
  await page.click(tr(button)+' input[type=checkbox]');await page.click('#applyTranslations');
  report.rewrite=await translate();
  assert.equal(await page.$eval(tr(button)+' textarea',n=>n.value),'Get yours');
  assert(await page.$eval(tr(button)+' input',n=>n.checked));await page.click('#applyTranslations');
  await set('#localeFamily','Arial');await page.click('#applyLocaleType');
  await shot('table-en');
  await set(tr(body)+' textarea','A considerably longer call to action than fits here. '.repeat(10)+String.fromCodePoint(0x10ffff));
  report.overflow=await page.$eval(tr(body)+' .warning',n=>n.textContent);
  assert.match(report.overflow,/溢出/);assert.match(report.overflow,/字形/);
  await page.$eval(tr(body),n=>n.scrollIntoView({block:'center'}));await shot('overflow');
  await pick(keys[2]);report.japanese=await translate();await page.click('#applyTranslations');
  await (await page.$('#localImport')).uploadFile(image,voice,long);
  await page.waitForFunction(()=>document.querySelector('#voiceFile').querySelector('option[value="Media/長い音声.wav"]'));
  await page.select('#localLayer',photo);await page.select('#localMedia','Media/ja-蜜桃.svg');
  await page.select('#voiceFile','Media/長い音声.wav');await page.click('#applyLocalMedia');
  await page.waitForSelector('[data-alert$=":voice"]');
  report.tooLong=await page.$eval('[data-alert$=":voice"]',n=>{n.scrollIntoView({block:'center'});return n.textContent;});
  await shot('voice-warning');
  await page.click('[data-alert$=":voice"]');await ready();
  assert((await page.evaluate(()=>window.vidbricks.selection())).some(key=>key.endsWith(':voice')));
  await seek(380);await open();await page.select('#voiceFile','Media/日本語.wav');await page.click('#applyLocalMedia');
  await page.waitForFunction(()=>!document.querySelector('[data-alert$=":voice"]'));
  await set('#localeCaptions','00:00:00,200 --> 00:00:02,500\nさわやかな、夏の始まり');
  await set('[data-field=captionY]',92);
  await page.click('#applySubtitles');await close();await save();await page.reload();await ready();await seek(380);
  await open();await page.click('#compareEditions');await page.waitForSelector('.comparisons img',{timeout:45000});
  await shot('compare');await close();
  const snapshot=await prepare({directory});
  const versions=production(snapshot.job,id).locales;
  report.items=[];
  for(const entry of versions) {
    const localized=editionSnapshot(directory,snapshot,{locale:entry.id});
    const graph=validateProject(localized.registry,localized.job.manifest,localized.job.values).get(id).graph;
    const field=(id,name)=>contentValue(localized.job.values,graph.nodes.get(id),name);
    const stats={name:entry.name,button:field(button,'text'),photo:field(photo,'asset'),voice:graph.all.find(n=>n.role==='voice')?.content.asset.default,
      subtitles:graph.all.filter(n=>n.role==='subtitle').length};
    if(entry.name==='日本語') {
      assert.equal(stats.photo,'Media/ja-蜜桃.svg');assert.equal(stats.voice,'Media/日本語.wav');assert.equal(stats.subtitles,1);
      const pcm=await mixAudio(localized);assert(pcm.some(v=>v));
      fs.writeFileSync(path.join(out,'subtitles.png'),await still(localized,40));
    } else {
      assert.equal(stats.photo,'Media/蜜桃.svg');assert.equal(stats.voice,undefined);assert.equal(stats.subtitles,0);
    }
    fs.writeFileSync(path.join(out,entry.name+'.png'),await still(localized,380));
    report.items.push(stats);
  }
  assert.equal(report.items[1].button,'Get yours');
  await open();await pick('master');await close();
  await page.click('#hits [data-hit$=":button"]:not(.outline)');await edit('立即选购');
  await open();await pick(keys[1]);await page.waitForSelector('[data-review="'+button+'"]');
  report.pending=await page.$eval(tr(button)+' textarea',n=>n.value);assert.equal(report.pending,'Get yours');
  await page.$eval(tr(button),n=>n.scrollIntoView({block:'center'}));await shot('review');
  await close();await page.click('#undo');await ready();
});
