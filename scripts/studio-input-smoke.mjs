import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {desktop} from './desktop/session.mjs';

await desktop(process.argv[2],async({open,directory})=>{
  // A new installation starts with an empty scene. Seed only this disposable
  // project with the same layered example used for clean-install checks.
  for(const name of ['src','public','vidbricks-project.json','vidbricks-refine.json'])
    fs.cpSync(new URL('../starter/'+name,import.meta.url),path.join(directory,name),{recursive:true});
  const file=path.join(directory,'vidbricks-refine.json');
  const original=fs.readFileSync(file);
  await open(async({page,show,ready,panel,shot,drag})=>{
    // No prompts leave the test. Delay native discovery and force a transport
    // failure to exercise focus, multiline input and retained drafts.
    await page.evaluateOnNewDocument(()=>{
      const fetch=window.fetch.bind(window);
      window.submissions=[];
      window.fetch=async(url,params)=>{
        if(url!=='/ai')return fetch(url,params);
        const body=JSON.parse(params.body);
        if(body.action==='agents'){
          await new Promise(done=>setTimeout(done,700));
          return Response.json({agents:[{id:'offline',identity:'test-identity',name:'Offline',available:true,protocol:'acp'}],
            preferred:'offline',apps:[]});
        }
        if(['refine','plan','consult','rebuild'].includes(body.action)){
          window.submissions.push([body.prompt,body.agent,body.agentIdentity]);
          return new Response('模拟发送失败',{status:422});
        }
        return fetch(url,params);
      };
    });
    await show();
    const placement=async mode=>{await (await panel('#dock')).select(mode);await ready();};
    const box=async()=>await (await panel('#properties')).boundingBox();
    const initial=await box();
    const divider=()=>panel('[role=separator]');
    await drag(await divider(),-60);
    assert.equal((await box()).width,initial.width+60);
    await placement('left');
    await (await divider()).focus();await page.keyboard.press('ArrowRight');
    const left=await box();
    assert.equal(left.x,0);assert.equal(left.width,initial.width+70);
    await (await panel('#collapse')).click();
    assert.equal(await page.$eval('#workspace',e=>e.offsetWidth),1440);
    await page.click('#expand');assert.deepEqual(await box(),left);
    await drag(await panel('#grip'),180,55,true);assert.deepEqual(await box(),left);
    await drag(await panel('#grip'),220,80);
    const moved=await box();
    assert.equal(await page.$eval('#panel',el=>el.dataset.mode),'float');
    await page.reload();await ready();
    assert.deepEqual(await box(),moved);
    await placement('reset');assert.deepEqual(await box(),initial);
    for(const lang of ['en','zh']){
      await page.select('#locale',lang);
      await page.waitForFunction(lang=>document.documentElement.lang.startsWith(lang)&&document.querySelector('#locale')?.value===lang,{},lang);
      await ready();
      assert.equal(await page.$eval('#save',n=>n.textContent.trim()),lang==='zh'?'保存':'Save');
      if(process.platform==='win32'){
        const keys=await page.$$eval('#shortcuts kbd',els=>els.map(el=>el.textContent));
        assert(keys.includes('Ctrl+S')&&keys.includes('Ctrl+Shift+Z')&&keys.includes('Ctrl'));
        assert(!keys.some(k=>k.includes('⌘')||k.includes('+ +')||k.endsWith('+')));
      }
      await shot(lang);
    }
    await page.evaluate(()=>window.vidbricks.seek(26));await ready();
    await page.click('#hits [data-hit="scene:title"]:not(.outline)');
    const text=await panel('[data-field=text]');
    await text.click();await text.evaluate(n=>n.select());
    await page.keyboard.sendCharacter('设计师手改 29');await page.keyboard.press('Tab');await ready();
    const title=()=>page.$eval('[data-demo-title]',n=>n.textContent);
    assert.equal(await title(),'设计师手改 29');
    await page.click('#assistant');await page.waitForSelector('#aiPrompt');
    const draft='输入测试 abc\n下一行';
    await page.keyboard.sendCharacter('输入测试 abc');
    await page.keyboard.down('Shift');
    try{await page.keyboard.press('Enter');}finally{await page.keyboard.up('Shift');}
    await page.keyboard.sendCharacter('下一行');
    await page.waitForFunction(()=>document.querySelector('#agentPicker')?.value==='offline');
    assert.equal(await page.evaluate(()=>document.activeElement.id),'aiPrompt');
    assert.equal(await page.$eval('#aiPrompt',n=>n.value),draft);
    assert.equal(await page.evaluate(()=>window.submissions.length),0);
    await page.keyboard.press('Enter');
    await page.waitForFunction(()=>document.querySelector('#aiSheet footer output.warning')?.textContent.includes('模拟发送失败'));
    assert.deepEqual(await page.evaluate(()=>window.submissions),[[draft,'offline','test-identity']]);
    assert.equal(await page.$eval('#aiPrompt',n=>n.value),draft);
    await shot('draft');
    await page.click('#aiSheet .close');
    await page.click('#assistant');
    assert.equal(await page.$eval('#aiPrompt',n=>n.value),draft);
    await page.click('#aiSheet .close');
    assert.equal(await title(),'设计师手改 29');
    assert.deepEqual(fs.readFileSync(file),original);
    await page.click('#undo');await ready();assert.notEqual(await title(),'设计师手改 29');
    await page.click('#redo');await ready();assert.equal(await title(),'设计师手改 29');
    if(process.platform==='win32'){
      await page.evaluate(()=>document.activeElement.blur());
      await page.keyboard.down('Control');
      try {
        await page.keyboard.press('z');await ready();assert.notEqual(await title(),'设计师手改 29');
        await page.keyboard.press('y');await ready();assert.equal(await title(),'设计师手改 29');
        await page.keyboard.press('s');
      } finally {await page.keyboard.up('Control');}
    } else await page.click('#save');
    await page.waitForFunction(()=>document.querySelector('#status').textContent==='已保存');
    assert(!fs.readFileSync(file).equals(original));
    await show();assert.equal(await title(),'设计师手改 29');
    console.log('PASS installed editor, floating/docked geometry, language, focus, failure recovery, undo and reopen');
  });
});
