// Offline handoff in one editor. No model, user project or desktop browser.
import './offline-environment.mjs';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {withPage} from '../../scripts/render/browser.mjs';
import {editLayers} from '../../src/layers.mjs';
import {startEditor} from '../editor.mjs';
import {installAuthor} from './offline-author.mjs';
import {templates} from '../src/effects.mjs';
import {saveJson,readJson} from '../../src/files.mjs';

const home=process.env.VIDBRICKS_HOME,directory=path.join(home,'handoff'),executable=path.join(home,'peer.mjs');
fs.cpSync(new URL('../../starter/',import.meta.url),directory,{recursive:true,filter:p=>path.basename(p)!=='.vidbricks'});
const file=path.join(directory,'vidbricks-refine.json');
const title='scene:title',art='scene:artwork';
const scene=readJson(path.join(directory,'vidbricks-project.json')).compositions[0];
const initial=editLayers(scene,{...readJson(file),positions:{[art]:[12,0],[title]:[-6,0]}},
  {[art]:{protect:['scaleX']},[title]:{effects:[templates.find(f=>f.type==='glow')]}});
saveJson(file,initial);
installAuthor(executable,async({call,prompt})=>{
  fs.writeFileSync(import.meta.filename+'.once',prompt,{flag:'wx'});
  const read=async(name,args)=>{
    const reply=await call(name,args);
    assert(!reply.isError,reply.content[0].text);
    return JSON.parse(reply.content[0].text);
  };
  const context=await read('studio_selection');
  assert.deepEqual(context.selection,['scene:title']);
  assert(prompt.includes('"referenceOnly":true'));
  const target=context.selection[0],frames=[0,26],path='work/layout.json';
  const design={width:640,height:360,fps:30,seconds:3,soundtrack:false,
    objects:[{id:'headline',kind:'text',text:'开放日',size:[420,60],pivot:[320,50],keys:[{f:0,opacity:0},{f:26,opacity:68}]}]};
  await read('video_workspace',{action:'write',path,content:JSON.stringify(design)});
  const approved=await read('video_workspace',{action:'present',path,frames,outcomes:[{goal:'标题改为开放日并调整透明度'}]});
  assert.equal(approved.status,'approved');
  await read('studio_preview',{revision:context.revision,operations:[
    {id:target,op:'text',value:'开放日'},{id:target,op:'layer',value:{opacity:68}}]});
  const {revision}=await read('video_frames',{frames});
  const result=await read('video_verify',{review:{revision,pass:true,outcomes:[{frames,finding:'标题已修改',pass:true}]}});
  assert.equal(result.delivery.status,'passed');
  return '已更新';
});
const server=await startEditor({directory,executable,hotfixes:{current:()=>undefined}});
try{
  await withPage({script:'window.seekFrame=()=>{}',job:{scene:{width:1480,height:960}}},async({page})=>{
    page.setDefaultTimeout(20000);
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    page.on('dialog',d=>d.accept());
    const edit=(label,value)=>page.evaluate((label,value)=>{
      const root=document.querySelector('#panel').shadowRoot;
      const input=root.querySelector('input[aria-label="'+label+'"]');
      if(!input||input.disabled)throw Error('Missing field '+label);
      if(value===undefined)return [input.value,input.placeholder];
      input.value=value;
      input.dispatchEvent(new Event('change',{bubbles:true}));
    },label,value);
    const hit=id=>page.click('#hits [data-hit="'+id+'"]:not(.outline)');
    const mode=()=>page.evaluate(()=>document.querySelector('#panel').shadowRoot.querySelector('[data-pose-mode][aria-pressed=false]').click());
    const titleText=()=>page.$eval('[data-demo-title]',n=>n.textContent);
    const capture=name=>process.env.VB_SCREENSHOTS&&page.screenshot({path:path.join(process.env.VB_SCREENSHOTS,name+'.png')});
    try{
      await page.goto(server.url);
      await page.waitForFunction(()=>window.vidbricks);
      await page.evaluate(()=>window.vidbricks.seek(26));
      await hit(art);await page.keyboard.down('Shift');await hit(title);await page.keyboard.up('Shift');
      assert.deepEqual(await edit('X'),['','混合']);
      assert(await page.evaluate(()=>[...document.querySelector('#panel').shadowRoot.querySelectorAll('.poseField')].every(label=>{
        const field=label.getBoundingClientRect(),count=label.nextElementSibling.getBoundingClientRect();
        return field.right<=count.left&&count.top<field.bottom&&count.bottom>field.top;
      })));
      await capture('multi');
      await edit('宽度 %',119);
      assert.equal((await edit('宽度 %'))[0],'119');
      await edit('高度 %',125);
      await mode();await edit('X',4096);
      await edit('X',8);
      await mode();await edit('Y',15);
      assert.equal((await edit('Y'))[0],'15');
      await page.click('#undo');assert.equal((await edit('Y'))[0],'0');
      await page.keyboard.down('Shift');await hit(title);await page.keyboard.up('Shift');
      assert.equal((await edit('X'))[0],'20');
      assert.equal((await edit('宽度 %'))[0],'100');
      assert.equal((await edit('高度 %'))[0],'125');
      await hit(title);assert.equal((await edit('X'))[0],'2');
      assert.equal((await edit('宽度 %'))[0],'119');
      assert.equal((await edit('高度 %'))[0],'125');
      await page.click('#assistant');
      await page.waitForFunction(()=>document.querySelector('#agentPicker')?.value==='pi');
      await page.$eval('#aiPrompt',n=>{
        n.value='只改标题，文字改成开放日，透明度改成 68%，参考 @展览图案';
        n.dispatchEvent(new Event('input'));
      });
      await page.click('#aiMentions [role=option]');
      await page.click('[data-mention-role=target]');
      await page.waitForSelector('[data-mention-role=reference]');
      await page.click('#aiRequest');
      await page.waitForSelector('.designApprove:enabled');
      // The turn owns the selection it received, even if the designer
      // changes the reference layer while reviewing the design.
      await hit(art);await edit('Y',-4);
      await page.click('.designApprove:enabled');
      await page.waitForSelector('#aiAccept:enabled',{visible:true});
      await page.waitForFunction(()=>document.querySelector('#aiAccept').textContent.includes('重新核对'));
      await page.click('#aiAccept');
      await page.waitForFunction(()=>document.querySelector('#status').textContent.includes('尚未应用'));
      await page.evaluate(()=>window.vidbricks.seekPreview(33));
      await page.click('#aiBefore');
      assert.equal(await page.evaluate(()=>window.vidbricks.playback().frame),33);
      await hit(art);assert.equal((await edit('Y'))[0],'-4');
      await hit(title);await edit('Y',21);
      await page.waitForFunction(()=>document.querySelector('#aiAccept').textContent.includes('重新核对'));
      await page.click('#aiAccept');
      await page.waitForFunction(()=>document.querySelector('#status').textContent.includes('尚未应用'));
      await page.click('.aiImpact summary');
      await page.click('.aiImpact input[data-property=text]');
      await capture('review');
      await page.click('[data-preview-selection]');
      await page.waitForFunction(()=>document.querySelectorAll('.versionList button').length===2);
      await page.click('.versionList button:first-child');
      await page.waitForSelector('.aiImpact input[data-property=opacity]');
      await page.click('.versionList button:last-child');
      await page.waitForFunction(()=>document.querySelector('.aiImpact input[data-property=opacity]')===null);
      assert.equal(await page.$('.aiImpact input[data-property=opacity]'),null);
      await page.click('#markNote');
      const note=async label=>{
        const find=s=>[...document.querySelectorAll('.notePanel button')].find(b=>b.textContent===s&&!b.disabled);
        await page.waitForFunction(find,{},label);
        await page.evaluate(s=>[...document.querySelectorAll('.notePanel button')].find(b=>b.textContent===s&&!b.disabled).click(),label);
      };
      await note('从选区新建');
      await page.select('[data-field=noteTarget]',title);
      await page.select('[data-field=noteExact]','radius');
      await page.$eval('[data-field=noteAmount]',n=>n.value='150');
      await note('保存批注');
      await page.waitForSelector('.noteProcess:enabled');
      await note('核对参数');await note('本地预览');await note('查看试改前');
      assert.equal(await titleText(),'开放日');
      await note('查看试改后');await note('放弃预览');
      assert.equal(await titleText(),'开放日');
      await note('核对参数');await note('本地预览');await note('保留为新候选');
      await page.waitForFunction(()=>document.querySelectorAll('.versionList button').length===3);
      await page.waitForSelector('.noteBindingHint:not([hidden])');
      await capture('note-trial');
      assert.deepEqual(readJson(file),initial);
      await page.click('#markNote');
      await page.click('.versionList button:nth-child(2)');
      await page.click('#aiAccept');
      await page.waitForFunction(()=>document.querySelector('#aiAccept')?.hidden);
      assert.equal(await titleText(),'开放日');
      assert.equal((await edit('Y'))[0],'21');
      assert.equal((await edit('透明 %'))[0],'100');
      await page.click('#undo');
      await page.waitForFunction(()=>document.querySelector('[data-demo-title]')?.textContent==='设计展厅');
      assert.equal((await edit('Y'))[0],'21');
      assert.equal((await edit('X'))[0],'2');
      assert.deepEqual(readJson(file),initial);
      assert.deepEqual(errors,[]);
    }catch(e){
      console.error(errors,await page.evaluate(()=>document.body.innerText.slice(-950)));
      if(fs.existsSync(executable+'.log'))console.error(fs.readFileSync(executable+'.log','utf8').slice(-1000));
      throw e;
    }
  });
  console.log('PASS · 单窗多选、参考、修改后复核、部分采用、分版切换与撤销');
}finally{await server.close();}
