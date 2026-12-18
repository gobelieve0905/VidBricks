import path from 'node:path';
import assert from 'node:assert/strict';
import {exercise,root} from './design-fixture.mjs';

await exercise('external',process.argv[2],async({page,seek,edit,openAI,send,shot,ready,report,save})=>{
  await seek(198);
  await page.click('#hits [data-hit="detail:product:price"]:not(.outline)');
  await edit('限时 ¥129 起');
  await seek(385);
  await page.click('#hits [data-hit="shop:button-text"]:not(.outline)');
  await openAI();
  await send('仅将行动按钮的文案改成「去尝鲜」。');
  await page.click('#aiAccept');await ready();await save();
  await page.reload();await ready();await seek(198);
  report.price=await page.$eval('#art [data-layer="detail:product:price"]',n=>n.textContent);
  assert.equal(report.price,'限时 ¥129 起');
  await shot('price');await seek(385);
  report.button=await page.$eval('#art [data-layer="shop:button-text"]',n=>n.textContent);
  assert.equal(report.button,'去尝鲜');await shot('button');
});
await exercise('direct',path.join(root,'starter'),async({page,seek,openAI,send,shot,ready,report,save,set})=>{
  await openAI('generate');
  await set('#aiPrompt','640x360，4秒，1个镜头，单镜头文字动画，标题「看见春天」，深绿色底色，白字，珊瑚色圆形装饰。无声。');
  await page.click('#aiRequest');await page.click('.aiSettingsConflict .primary');
  await page.waitForSelector('#aiAccept',{visible:true,timeout:180000});
  await page.click('#aiAccept');await ready();await save();
  await page.reload();await ready();await seek(39);
  report.text=await page.$$eval('#art [data-rich]',items=>items.map(n=>n.textContent));
  assert(report.text.includes('看见春天'));
  await shot('result');
});
