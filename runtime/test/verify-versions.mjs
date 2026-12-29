import assert from 'node:assert/strict';
import {checkImeKeys} from './ime-keys.mjs';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {startEditor} from '../editor.mjs';
import {withPage} from '../../scripts/render/browser.mjs';
import {captureVersion} from '../version-files.mjs';
import {listVersions} from '../version-store.mjs';
import {readJson} from '../../src/files.mjs';

const rename=fs.renameSync;
const root=fs.mkdtempSync(path.join(os.tmpdir(),'vb-versions-ui-'));
let editor;
try{
  const directory=path.join(root,'project');
  let fail='';
  fs.renameSync=(from,to)=>{
    if(fail&&to===path.join(directory,fail))throw Object.assign(Error('ENOSPC'),{code:'ENOSPC'});
    return rename(from,to);
  };
  fs.cpSync(new URL('../../starter/',import.meta.url),directory,{recursive:true,filter:file=>path.basename(file)!=='.vidbricks'});
  const empty=await startEditor({directory,hotfixes:{current:()=>undefined}});
  try{
    await withPage({script:'window.seekFrame=()=>{}',job:{scene:{width:1050,height:800}}},async({page})=>{
      page.setDefaultTimeout(5000);
      await page.evaluateOnNewDocument(()=>{
        const send=window.fetch.bind(window);
        window.fetch=(url,options)=>{
          const u=new URL(url,location.href);
          if(u.origin!==location.origin||u.pathname==='/ai'&&JSON.parse(options.body).action!=='versions')
            throw Error('空历史只允许本地读取');
          return send(url,options);
        };
      });
      await page.goto(empty.url);
      await page.waitForFunction(()=>window.vidbricks);
      await page.click('#versionHistory');
      await page.waitForSelector('#historyDialog input[placeholder="为第一个版本命名"]',{visible:true});
      assert.equal(await page.$eval('.versionPanel',p=>p.innerText.includes('比较当前帧')),false);
      assert.equal(await page.$eval('#versionHistory span',n=>getComputedStyle(n).display),'none');
      // Exercise a separate history fixture without writing to the project.
      await page.keyboard.press('Escape');
      await page.waitForSelector('#historyDialog',{hidden:true});
      await page.setViewport({width:680,height:800});
      await page.evaluate(()=>{
        const send=window.fetch;
        window.fetch=(url,options)=>{
          if(new URL(url,location.href).pathname==='/ai'&&JSON.parse(options.body).action==='versions')
            return Promise.resolve(Response.json({items:[
              {id:'intro',name:'访谈开场字幕'.repeat(18),source:'named',status:'complete',date:new Date().toISOString()},
              {id:'rough',name:'粗剪',source:'save',status:'incomplete',date:new Date().toISOString()}
            ]}));
          return send(url,options);
        };
      });
      await page.click('#versionHistory');
      await page.waitForSelector('.versionRows article',{visible:true});
      assert.ok(await page.$eval('.versionPanel',n=>n.scrollWidth===n.clientWidth));
      assert.ok(await page.$eval('.versionRows article:last-child .versionName',n=>n.disabled));
      await page.select('[data-field=versionFilter]','pinned');
      await page.click('.versionRows button');
      assert.equal(await page.$$eval('.versionRows article',nodes=>nodes.length),2);
    });
  }finally{await empty.close();}
  const doc={manifest:readJson(path.join(directory,'vidbricks-project.json')),values:readJson(path.join(directory,'vidbricks-refine.json'))};
  const image=path.join(directory,'public/artwork/sunrise.svg');
  const original=fs.readFileSync(image);
  doc.manifest.compositions[0].objects[0].name='历史窗景';
  const point=await captureVersion(directory,doc,{name:'原版',source:'save'});
  fs.copyFileSync(path.join(directory,'public/artwork/night.svg'),image);
  const newer=fs.readFileSync(image);
  editor=await startEditor({directory,hotfixes:{current:()=>undefined}});
  await withPage({script:'window.seekFrame=()=>{}',job:{scene:{width:1450,height:900}}},async({page})=>{
    const errors=[];
    page.on('pageerror',error=>errors.push(error.message));
    page.setDefaultTimeout(9000);
    await page.evaluateOnNewDocument(()=>{
      window.actionLog=[];
      const send=window.fetch.bind(window);
      window.fetch=(url,options)=>{
        const u=new URL(url,location.href);
        if(u.origin!==location.origin)throw Error('禁止外部访问');
        if(u.pathname==='/save'){
          const response=send(url,options);
          window.saveResult=response.then(r=>r.ok?r.clone().json():{failed:r.status});
          return response;
        }
        if(u.pathname==='/ai'){
          const {action}=JSON.parse(options.body);
          if(action==='agents')return Promise.resolve(Response.json({agents:[],apps:[]}));
          window.actionLog.push(action);
          if(action==='models')return Promise.resolve(Response.json({models:[]}));
          if(!['versionUsage','cleanupVersion','resumeCleanup','versions','editVersion','compareVersions','checkpoint','history','resumeCreation','restore'].includes(action))
            throw Error('禁止模型请求 '+action);
        }
        return send(url,options);
      };
    });
    await page.goto(editor.url);
    await page.waitForFunction(()=>window.vidbricks);
    await page.click('#moreWorkspace');await page.click('#help');
    await page.waitForSelector('#buildIdentity',{visible:true});
    assert.match(await page.$eval('#buildIdentity',n=>n.textContent),/编辑器 p0.*运行时 p0.*notes.*history/);
    await page.keyboard.press('Escape');
    const jump=await page.evaluate(()=>{
      document.querySelector('#agent-layers').shadowRoot.querySelector('[data-id="scene:title"] .name').click();
      const panel=document.querySelector('#panel').shadowRoot;
      const field=panel.querySelector('[data-field=text]');
      field.closest('details').open=false;
      const picker=panel.querySelector('[data-jump=field]');
      picker.value=[...picker.options].find(o=>o.textContent.endsWith(' · '+field.ariaLabel)).value;
      picker.dispatchEvent(new Event('change'));
      return panel.activeElement===field&&field.closest('details').open;
    });
    assert.ok(jump);
    await page.evaluate(()=>window.actionLog=[]);
    await page.focus('#versionHistory');
    await page.keyboard.press('Enter');
    await page.waitForSelector('#historyDialog .versionRows article',{visible:true});
    assert.ok(await page.$eval('.compareHistory',n=>n.hidden));
    assert.ok(await page.$eval('.versionPanel',n=>n.scrollWidth===n.clientWidth));
    assert.equal(await page.$eval('#historyDialog',n=>n.innerText.includes('继续中断的清理')),false);
    await page.keyboard.press('Escape');
    await page.waitForFunction(()=>!document.querySelector('#historyDialog')&&document.activeElement.id==='versionHistory');
    await page.click('#launcher');await page.type('#query','版本历史');
    await checkImeKeys(page,'#query',['ArrowDown','ArrowUp','Enter']);
    await page.keyboard.press('Enter');
    const panel='.versionPanel';
    const click=label=>page.evaluate(label=>{
      const button=[...document.querySelectorAll('.versionPanel button')].find(n=>n.textContent===label);
      if(!button)throw Error('找不到 '+label);
      if(button.closest('details'))button.closest('details').open=true;
      button.click();
    },label);
    try{
      await page.waitForSelector('.versionRows article',{visible:true});
      await page.type(panel+' > .versionControls input','Draft');
      await checkImeKeys(page,panel+' > .versionControls input');
      await page.keyboard.press('Enter');
      await page.waitForFunction(()=>document.querySelectorAll('.versionRows article').length===2);
      assert.ok(await page.evaluate(()=>window.actionLog.every(action=>['versions','checkpoint'].includes(action))));
      await click('重命名');
      await page.type('.versionRows article input','Final');
      await checkImeKeys(page,'.versionRows article input',['Escape','Enter']);
      await click('确定');
      await page.waitForFunction(()=>document.querySelector('.versionRows').innerText.includes('Final'));
      await click('固定版本');
      await page.waitForFunction(()=>document.querySelector('.versionRows').textContent.includes('取消固定'));
      await page.select('[data-field=versionFilter]','pinned');
      assert.equal(await page.$$eval('.versionRows article',nodes=>nodes.length),1);
      await page.click('.compareHistory summary');
      const first=await page.$eval('[data-field=versionA]',n=>n.value);
      const second=await page.$eval('[data-field=versionB]',n=>n.value);
      await page.select('[data-field=versionB]',first);
      assert.ok(await page.$eval('.compareHistory button',n=>n.disabled));
      await page.select('[data-field=versionB]',second);
      await click('比较当前帧');
      await page.waitForFunction(()=>document.querySelectorAll('.versionPair img').length===2);
      const summary=await page.$eval('.versionComparison',n=>n.innerText);
      assert.match(summary,/中央/);
      assert.match(summary,/展览图案.*晨光.*夜色/);
      assert.doesNotMatch(summary,/scene:|media\//);
      await page.click('.historyChanges summary');
      assert.match(await page.$eval('.versionComparison',n=>n.innerText),/media\//);
      assert.equal(await page.$('.versionPanel .versionPair'),null);
      assert.equal(await page.$('#historyApply'),null);
      await page.click('.historyModes [data-mode=right]');
      await page.waitForSelector('.historyStage .versionPair.single');
      assert.ok(await page.$eval('.historyBar',bar=>bar.getBoundingClientRect().bottom<=bar.closest('dialog').getBoundingClientRect().bottom));
      await page.$eval('.historySeek input',n=>{n.value=3;n.dispatchEvent(new Event('change'));});
      await page.waitForFunction(()=>document.querySelector('.versionPair.single small')?.textContent.includes('帧 3 '));
      await page.click('.historyModes [data-mode=both]');
      assert.ok(listVersions(directory).some(n=>n.pinned&&n.name==='Final'));
      await page.select('[data-field=versionFilter]','all');
      await page.type(panel+' > .versionControls input','Remove');
      await click('保存版本');
      await page.waitForFunction(()=>document.querySelectorAll('.versionRows article').length===3);
      const confirmation=new Promise(resolve=>page.once('dialog',async d=>{
        const message=d.message();await d.accept();resolve(message);
      }));
      await click('删除版本');
      await page.waitForFunction(()=>document.querySelectorAll('.versionRows article').length===2);
      assert.match(await confirmation,/Remove.*共享.*预计可回收/s);
      assert.ok(!listVersions(directory).some(n=>n.name==='Remove'));
      assert.match(await page.$eval('.versionRows',n=>n.innerText),/完整/);
      await page.click('.historyEmpty button');
      await page.waitForSelector('#historyApply',{visible:true});
      await page.click('#historyMotion');
      await page.waitForFunction(()=>!document.querySelector('#historyDialog').hasAttribute('aria-busy'),{timeout:60000});
      assert.equal(await page.$eval('.historyStage output',n=>n.textContent),'');
      await page.$eval('.historySeek input',n=>{n.value=5;n.dispatchEvent(new Event('change'));});
      await page.waitForFunction(()=>document.querySelector('.historyStage .versionPair small')?.innerText.includes('5f'));
      await page.evaluate(()=>[...document.querySelectorAll('#historyDialog button')].find(b=>b.innerText==='关闭预览').click());
      assert.equal(await page.$('#historyApply'),null);
      await click('原版');
      await page.waitForSelector('#historyApply',{visible:true});
      assert.equal(fs.existsSync(path.join(directory,'public/vb-history')),false);
      fail='.vidbricks/versions/index.json';
      await page.click('#historyApply');
      await page.waitForFunction(()=>document.querySelector('#historyDialog').innerText.includes('ENOSPC'));
      assert.notEqual(await page.evaluate(()=>window.vidbricks.composition().objects[0].name),'历史窗景');
      fail='';
      await page.click('#historyApply');
      const name=()=>window.vidbricks.composition().objects[0].name;
      await page.waitForFunction(()=>window.vidbricks.composition().objects[0].name==='历史窗景');
      await page.evaluate(()=>document.querySelector('#undo').click());
      assert.notEqual(await page.evaluate(name),'历史窗景');
      await page.evaluate(()=>document.querySelector('#redo').click());
      assert.equal(await page.evaluate(name),'历史窗景');
      fail='vidbricks-project.json';
      await page.evaluate(()=>document.querySelector('#save').click());
      await page.waitForFunction(()=>document.querySelector('#notice').textContent.includes('ENOSPC')&&!document.querySelector('#save').disabled);
      assert.notEqual(readJson(path.join(directory,fail)).compositions[0].objects[0].name,'历史窗景');
      fail=process.argv.includes('--fail-index')?'.vidbricks/versions/index.json':'';
      await page.evaluate(()=>document.querySelector('#save').click());
      const result=await page.evaluate(()=>window.saveResult);
      assert.equal(result.failed,undefined);
      if(fail)assert.match(result.historyError??'',/ENOSPC/);
      else assert.equal(result.historyError,undefined);
      await page.waitForFunction(()=>document.querySelector('#save').disabled&&!document.querySelector('#undo').disabled);
      if(fail){
        await page.waitForFunction(()=>document.querySelector('#notice').textContent.includes('历史登记失败'));
        assert.ok(!listVersions(directory).some(x=>x.source==='restore'));
        fail='';
      }else assert.equal(listVersions(directory).find(x=>x.source==='restore')?.restoredFrom,point.id);
      assert.ok(fs.readFileSync(image).equals(newer));
      assert.ok(fs.readFileSync(path.join(directory,'public/vb-history',fs.readdirSync(path.join(directory,'public/vb-history'))[0])).equals(original));
      await page.reload();
      await page.waitForFunction(()=>window.vidbricks);
      assert.equal(await page.evaluate(name),'历史窗景');
      await page.click('#assistant');
      await page.waitForSelector('#aiPrompt',{visible:true});
      // Version actions stay local even with an unsent request in the composer.
      await page.waitForSelector('#aiSheet .aiLog[aria-label]');
      await page.waitForSelector('#agentPicker option');
      await page.type('#aiPrompt','恢复快照');
      assert.equal(await page.$eval('#aiPrompt',el=>el.value),'恢复快照');
      await page.locator('#aiMore').click();
      await page.locator('#aiLocalHistory').click();
      await page.waitForSelector('#historyDialog .versionRows article',{visible:true});
      await page.keyboard.press('Escape');
      await page.waitForSelector('#historyDialog',{hidden:true});
      assert.equal(await page.$eval('#aiPrompt',el=>el.value),'恢复快照');
      assert.deepEqual(errors,[]);
      console.log('PASS history list, create, rename, pin, filter, compare, restore, undo, redo, save, reopen');
    }catch(e){
      console.error(errors,await page.evaluate(()=>({
        dialog:document.querySelector('#historyDialog')?.innerText.slice(-600),
        notice:document.querySelector('#notice')?.textContent,
        actions:window.actionLog?.slice(-6),
        panel:document.querySelector('#aiSheet')?.innerText.slice(-350)
      })).catch(()=>null));
      throw e;
    }
  });
}finally{fs.renameSync=rename;try{await editor?.close();}finally{fs.rmSync(root,{recursive:true,force:true});}}
