// No provider discovery. Every RPC is served by a local, deterministic fixture.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {withPage} from '../../scripts/render/browser.mjs';
import {levels} from './rule-case.mjs';
import {fixture,revisionCase} from './creation-case.mjs';
import {compileScene} from '../agent-scene.mjs';
import {replaceScene} from '../src/story.mjs';
import {editLayers} from '../../src/layers.mjs';
import {prepare,still} from '../host.mjs';
import {startEditor} from '../editor.mjs';
import {hotfixStore} from '../hotfix.mjs';
import {saveJson,readJson} from '../../src/files.mjs';

const home=fs.mkdtempSync(path.join(os.tmpdir(),'vb-creation-protect-'));
let server;
try{
  const directory=path.join(home,'project'),executable=path.join(home,'fixture.mjs');
  const setup=fixture(directory,false),{id}=setup;
  const {scene}=compileScene(revisionCase(),{...setup,files:setup.media,brief:''});
  const doc=replaceScene(setup.doc,id,scene);
  const starter=path.resolve(import.meta.dirname,'../../starter');
  const {art,components}=readJson(path.join(starter,'vidbricks-project.json'));
  fs.cpSync(path.join(starter,'src'),path.join(directory,'src'),{recursive:true});
  Object.assign(doc.manifest,{art,components});
  doc.manifest.componentVersions.Ribbon=1;
  scene.objects.push({id:'badge',name:'徽标',component:'Ribbon',props:{radius:12},content:{text:'徽标',color:'#265544'},
    pivot:[55,330],size:[80,36],from:0,to:90,scalable:true});
  doc.values=editLayers(scene,{...doc.values,content:{'gel-23':{asset:'gel-2.svg'}}},{sky:{locked:true}});
  const script=path.join(directory,'src/components/Ribbon.tsx'),originalScript=fs.readFileSync(script);
  const click=async(page,scope,label)=>{
    await page.waitForFunction((s,l)=>[...document.querySelectorAll(s+' button')].some(n=>n.textContent===l),{},scope,label);
    await page.evaluate((s,l)=>[...document.querySelectorAll(s+' button')].find(n=>n.textContent===l).click(),scope,label);
  };
  const file=path.join(directory,'vidbricks-project.json');
  saveJson(file,doc.manifest);saveJson(path.join(directory,'vidbricks-refine.json'),doc.values);
  const countFile=path.join(home,'requests.txt');
  fs.writeFileSync(countFile,'');
  const calls=()=>fs.statSync(countFile).size;
  fs.writeFileSync(executable,`
    import fs from 'node:fs';
    import {createInterface} from 'node:readline';
    if(process.argv.includes('--version')){console.log('1.10.0');process.exit();}
    const model={provider:'local',id:'fixture',name:'Offline',input:['text']};
    const send=row=>console.log(JSON.stringify(row));
    for await(const line of createInterface({input:process.stdin})){
      const {id,type,message}=JSON.parse(line);
      send({type:'response',id,success:true,data:{model,models:[model],disposition:'started'}});
      if(type!=='prompt')continue;
      fs.appendFileSync(${JSON.stringify(countFile)},'1');
      const data=message.startsWith('验收生成视频')?{pass:true}:/飞进去|改四球/.test(message)?
        ${JSON.stringify(revisionCase('four'))}:${JSON.stringify(revisionCase('mixed'))};
      send({type:'message_end',message:{role:'assistant',stopReason:'stop',content:[{type:'text',text:JSON.stringify(data)}]}});
      send({type:'agent_settled'});
    }`);
  server=await startEditor({directory,executable,hotfixes:hotfixStore({home})});
  await withPage({script:'window.seekFrame=()=>{}',job:{scene:{width:1480,height:980}}},async({page})=>{
    page.setDefaultTimeout(13000);
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    const open=async(text,trial=false)=>{
      await page.click('#assistant');
      await page.waitForSelector('#aiModel option[value="local/fixture"]');
      await page.$eval('#aiPrompt',(n,text)=>{n.value=text;n.dispatchEvent(new Event('input'));},text);
      await page.click('#aiRequest');
      if(trial){
        await page.waitForFunction(()=>document.querySelector('#aiSheet').innerText.includes('独立方案，仅预览'));
        assert(await page.$eval('#aiAccept',n=>n.hidden&&n.disabled));
        return;
      }
      try{await page.waitForSelector('#aiAccept:enabled',{visible:true});}
      catch(err){console.error(errors,await page.$eval('#aiSheet',n=>n.innerText.slice(-500)));throw err;}
    };
    const ready=()=>page.waitForFunction(()=>window.vidbricks?.sequences().some(n=>n.id==='sky'&&n.locked));
    const state=()=>page.evaluate(()=>{
      const scene=window.vidbricks.composition(),get=id=>scene.objects.find(n=>n.id===id);
      return [get('gel-23').size[0],scene.timing.events[0].sources.length,get('sky').props.tint,!!get('bgm')];
    });
    const original=[36,5,'#162346',true];
    await page.goto(server.url);await ready();
    await open('如果改四球会怎样？',true);
    assert.deepEqual(await state(),original);
    await page.click('#aiDiscard');await page.reload();await ready();
    assert.deepEqual(await state(),original);
    const start=calls();
    await page.evaluate(()=>{
      const send=window.fetch;
      window.steps=[];
      window.fetch=(url,options)=>{
        if(url==='/ai')window.steps.push([JSON.parse(options.body).action,Math.round(performance.now())]);
        return send(url,options);
      };
    });
    const mark=label=>page.evaluate(name=>window.steps.push([name,Math.round(performance.now())]),label);
    await open('只放大第 23 个球');
    await mark('candidate');
    const generated=calls()-start;
    assert.ok(generated>0);
    assert.deepEqual(await state(),original);
    assert.match(await page.$eval('.aiDiff',n=>n.textContent),/gel-23/);
    assert.match(await page.$eval('.aiDiff',n=>n.textContent),/结构通过.*玩法未验证.*视觉待审/);
    await click(page,'.creationSteps','四步预览');
    await page.waitForSelector('.creationSteps canvas');
    await mark('prototype');
    await click(page,'.creationSteps','2 关键画面');
    await click(page,'.creationSteps','帧 0');
    await mark('key');
    await click(page,'.creationSteps','3 完整动画');
    await page.waitForFunction(()=>window.vidbricks.playback().playing);
    await click(page,'.creationSteps','暂停');
    await mark('playback');
    await click(page,'.creationSteps','4 精修');
    await mark('refine');
    assert(await page.$eval('.aiDiff',n=>n.open));
    const steps=await page.evaluate(()=>window.steps);
    assert.deepEqual(steps.map(([name])=>name).filter(name=>['plan','createShot','candidate','prototype','key','playback','refine'].includes(name)),
      ['plan','createShot','candidate','prototype','key','playback','refine']);
    assert.equal(calls()-start,generated);
    console.log('R5.3',JSON.stringify({generated,additional:calls()-start-generated,steps:steps.map(([k,t])=>[k,t-steps[0][1]])}));
    assert.deepEqual(await state(),original);
    fs.appendFileSync(script,'\n// external edit');
    await page.click('#aiAccept');
    await page.waitForFunction(()=>document.querySelector('#aiSheet').innerText.includes('脚本已变化'));
    assert.deepEqual(await state(),original);
    fs.writeFileSync(script,originalScript);
    await page.click('#aiDiscard');
    assert.deepEqual(await state(),original);
    await page.reload();await ready();await open('只放大第 23 个球');
    const external=readJson(file);
    external.compositions[0].objects.find(n=>n.id==='gel-24').pivot=[260,80];
    saveJson(file,external);
    await page.click('#aiAccept');
    await page.waitForFunction(()=>document.querySelector('#aiSheet').innerText.includes('已合并最新草稿'));
    assert.deepEqual(await state(),original);
    const preserved=()=>page.evaluate(()=>window.vidbricks.composition().objects.find(n=>n.id==='gel-24').pivot);
    assert.deepEqual(await preserved(),[260,80]);
    await page.click('#aiAccept');
    await page.waitForFunction(()=>document.querySelector('#status').classList.contains('dirty'));
    assert.deepEqual(await state(),[52,...original.slice(1)]);
    await page.click('#undo');assert.deepEqual(await state(),original);assert.deepEqual(await preserved(),[260,80]);
    await page.reload();await ready();
    await open('这次让四个飞进去');
    await page.click('#aiAccept');
    await page.waitForFunction(()=>window.vidbricks.composition().timing.events[0].sources.length===4);
    assert.deepEqual(await state(),[36,4,...original.slice(2)]);
    await page.click('#undo');assert.deepEqual(await state(),original);
    await page.click('#redo');
    await page.evaluate(()=>{
      const send=window.fetch;
      window.fetch=(url,options)=>{
        if(url==='/save'){
          window.fetch=send;
          return send(url,{...options,body:JSON.stringify({...JSON.parse(options.body),revision:'stale'})});
        }
        return send(url,options);
      };
    });
    await page.click('#save');
    await page.waitForFunction(()=>document.querySelector('#notice').textContent.includes('工程已由其他窗口修改'));
    assert.equal(readJson(file).compositions[0].timing.events[0].sources.length,5);
    assert.deepEqual(await state(),[36,4,...original.slice(2)]);
    assert.deepEqual(fs.readFileSync(script),originalScript);
    await page.click('#save');
    await page.waitForFunction(()=>document.querySelector('#status').textContent==='已保存');
    await page.reload();await ready();
    assert.deepEqual(await state(),[36,4,...original.slice(2)]);
    assert.equal(readJson(file).compositions[0].objects.find(n=>n.id==='gel-13').to,90);
    assert.deepEqual(fs.readFileSync(script),originalScript);
    assert.equal(readJson(path.join(directory,'vidbricks-refine.json')).content['gel-23'].asset,'gel-2.svg');
    assert(fs.existsSync(path.join(directory,'public/gel-2.svg')));
    await page.$eval('[data-hit="badge"]',n=>n.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true})));
    await click(page,'.resourceMenu','导出选区为组件…');await click(page,'#resourceExport','完成');
    assert.deepEqual(errors,[]);
  });
  await server.close();server=null;
  const dir=path.join(directory,'Exports'),transfer=path.join(home,'badge.vbcomponent');
  fs.copyFileSync(path.join(dir,fs.readdirSync(dir).find(n=>n.endsWith('.vbcomponent'))),transfer);
  const dest=path.join(home,'dest');
  fixture(dest,false);
  fs.rmSync(directory,{recursive:true});
  server=await startEditor({directory:dest,executable,hotfixes:hotfixStore({home})});
  await withPage({script:'window.seekFrame=()=>{}',job:{scene:{width:1480,height:980}}},async({page})=>{
    page.setDefaultTimeout(12000);
    await page.goto(server.url);
    await page.waitForSelector('[data-filter=effects]');
    await page.click('[data-filter=effects]');await click(page,'#effectPresets','导入 / 导出');
    const chooser=page.waitForFileChooser();
    await click(page,'#resourceHub','导入资源包');await (await chooser).accept([transfer]);
    await click(page,'#resourceImport','导入当前工程');
    await page.waitForSelector('#resourceImport',{hidden:true});
    await click(page,'#resourceHub','插入');
    await click(page,'#reviewDrawing','信任并插入');
    await page.waitForSelector('#resourceHub',{hidden:true});
    await page.click('#save');
    await page.waitForFunction(()=>document.querySelector('#status').textContent==='已保存');
    fs.unlinkSync(transfer);
    await page.reload();
    await page.waitForSelector('iframe[title="VidBricks TSX"]');
  });
  const exported=await prepare({directory:dest,mode:'export'});
  assert(exported.job.manifest.art&&fs.existsSync(path.join(dest,exported.job.manifest.art)));
  assert((await still(exported,20)).length>1000);
  await server.close();server=null;
  const game=path.join(home,'game'),data=fixture(game,false);
  const gameScene=compileScene(levels(),{...data,files:data.media,brief:''}).scene;
  const gameDoc=replaceScene(data.doc,id,gameScene);
  const gameFile=path.join(game,'vidbricks-project.json');
  saveJson(gameFile,gameDoc.manifest);
  server=await startEditor({directory:game,executable,hotfixes:hotfixStore({home})});
  await withPage({script:'window.seekFrame=()=>{}',job:{scene:{width:1480,height:980}}},async({page})=>{
    page.setDefaultTimeout(15000);
    const errors=[];page.on('pageerror',e=>errors.push(e.message));
    await page.goto(server.url);await page.waitForSelector('#assistant');
    await page.click('#assistant');
    await page.waitForSelector('#aiModel option[value="local/fixture"]');
    await page.$eval('#aiPrompt',n=>{n.value='从第二关起都四球融合';n.dispatchEvent(new Event('input'));});
    await page.click('#aiRequest');
    try{
      await page.waitForSelector('#aiAccept:enabled',{visible:true});
      await page.click('#aiAccept');
      await page.waitForFunction(()=>window.vidbricks.composition().timing.events[1].sources.length===4);
      await page.click('#save');await page.waitForFunction(()=>document.querySelector('#status').textContent==='已保存');
      assert.deepEqual(readJson(gameFile).compositions[0].timing.events.map(e=>e.sources.length),[5,4,4]);
      await page.reload();await page.waitForSelector('[data-filter=effects]');
      await page.click('[data-filter=effects]');await click(page,'#effectPresets','导入 / 导出');
      await click(page,'#resourceHub','提取当前关卡');
      await click(page,'#resourceHub','预览与测试');
      await page.waitForSelector('#logicPreview canvas');
      await click(page,'#logicPreview','另存版本');
      await page.waitForFunction(()=>document.querySelector('#resourceHub').innerText.includes('1.0.1'));
      await click(page,'#resourceHub','导出');
      await page.waitForSelector('#resourceExport');
      assert.match(await page.$eval('#resourceExport',el=>el.innerText),/vbcomponent/);
      await click(page,'#resourceExport','完成');
      assert.deepEqual(errors,[]);
    }catch(e){console.error(errors,await page.evaluate(()=>document.body.innerText.slice(-800)));throw e;}
  });
  console.log('PASS',process.platform,'rule edit, playback, version, module export');
  console.log('PASS',process.platform,'offline fixture, locks, script conflict, refreshed preview, event, undo, save retry, reopen, cross-project TSX export');
}finally{
  try{await server?.close();}finally{fs.rmSync(home,{recursive:true,force:true});}
}
