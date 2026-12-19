import assert from 'node:assert/strict';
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
  fs.cpSync(new URL('../../starter/',import.meta.url),directory,{recursive:true});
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
      const send=window.fetch.bind(window);
      window.fetch=(url,options)=>{
        const u=new URL(url,location.href);
        if(u.origin!==location.origin)throw Error('禁止外部访问');
        if(u.pathname==='/ai'){
          const {action}=JSON.parse(options.body);
          if(action==='models')return Promise.resolve(Response.json({models:[]}));
          if(!['versionUsage','cleanupVersion','resumeCleanup','versions','editVersion','compareVersions','checkpoint','history','resumeCreation','restore'].includes(action))
            throw Error('禁止模型请求 '+action);
        }
        return send(url,options);
      };
    });
    await page.goto(editor.url);
    await page.waitForFunction(()=>window.vidbricks);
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
    await page.click('#assistant');await page.select('#aiMode','restore');
    const panel='.versionPanel';
    const click=label=>page.evaluate(label=>{
      const button=[...document.querySelectorAll('.versionPanel button')].find(n=>n.textContent===label);
      if(!button)throw Error('找不到 '+label);
      button.click();
    },label);
    try{
      await page.waitForSelector('.versionRows article',{visible:true});
      await page.type(panel+' > .versionControls input','Draft');
      await click('创建检查点');
      await page.waitForFunction(()=>document.querySelectorAll('.versionRows article').length===2);
      await click('命名');
      await page.type('.versionRows article input','Final');
      await click('确定');
      await page.waitForFunction(()=>document.querySelector('.versionRows').innerText.includes('Final'));
      await click('固定');
      await page.waitForFunction(()=>document.querySelector('.versionRows').innerText.includes('取消固定'));
      await page.select('[data-field=versionFilter]','pinned');
      assert.equal(await page.$$eval('.versionRows article',nodes=>nodes.length),1);
      await click('比较当前帧');
      await page.waitForFunction(()=>document.querySelectorAll('.versionPair img').length===2);
      assert.ok(listVersions(directory).some(n=>n.pinned&&n.name==='Final'));
      await page.select('[data-field=versionFilter]','all');
      await page.type(panel+' > .versionControls input','Remove');
      await click('创建检查点');
      await page.waitForFunction(()=>document.querySelectorAll('.versionRows article').length===3);
      const confirmation=new Promise(resolve=>page.once('dialog',async d=>{
        const message=d.message();await d.accept();resolve(message);
      }));
      await click('清理');
      await page.waitForFunction(()=>document.querySelectorAll('.versionRows article').length===2);
      assert.match(await confirmation,/Remove.*共享.*预计可回收/s);
      assert.ok(!listVersions(directory).some(n=>n.name==='Remove'));
      await click('原版');
      await page.waitForFunction(()=>!document.querySelector('#aiAccept').hidden&&!document.querySelector('#aiAccept').disabled);
      assert.equal(fs.existsSync(path.join(directory,'public/vb-history')),false);
      fail='.vidbricks/versions/index.json';
      await page.click('#aiAccept');
      await page.waitForFunction(()=>document.querySelector('#aiSheet').innerText.includes('ENOSPC'));
      assert.notEqual(await page.evaluate(()=>window.vidbricks.composition().objects[0].name),'历史窗景');
      fail='';
      await page.click('#aiAccept');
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
      assert.deepEqual(errors,[]);
      console.log('PASS history list, create, rename, pin, filter, compare, restore, undo, redo, save, reopen');
    }catch(e){console.error(errors,await page.$eval('#aiSheet',n=>n.innerText.slice(-600)));throw e;}
  });
}finally{fs.renameSync=rename;try{await editor?.close();}finally{fs.rmSync(root,{recursive:true,force:true});}}
