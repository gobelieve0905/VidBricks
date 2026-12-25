import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';

const temp=fs.mkdtempSync(path.join(os.tmpdir(),'vb-native-ui-'));
process.env.VIDBRICKS_HOME=temp;
delete process.env.VIDBRICKS_AGENT;
delete process.env.VIDBRICKS_PI;
// The release smoke test uses the exact modules from the packaged CLI.
const root=process.argv[2]==='--packaged'?path.resolve(process.argv[3]):path.resolve(import.meta.dirname,'../..');
const load=name=>import(pathToFileURL(path.join(root,name)).href);
const {linkAgent}=await load('src/agent-catalog.mjs');
const {withPage}=await load('scripts/render/browser.mjs');
const {startEditor}=await load('runtime/editor.mjs');
const log=path.join(temp,'native.jsonl');
const fixture=fileURLToPath(new URL('../../test/native-client-fixture.mjs',import.meta.url));
linkAgent({id:'offline',name:'Offline client',protocol:'codex',command:process.execPath,args:[fixture,'codex',log]});
const directory=path.join(temp,'样例 视频');
fs.cpSync(path.resolve(import.meta.dirname,'../../starter'),directory,{recursive:true,filter:source=>path.basename(source)!=='.vidbricks'});
const editor=await startEditor({directory});
const snap=async(page,name)=>{
  if(process.env.VB_SCREENSHOTS)await page.screenshot({path:path.join(process.env.VB_SCREENSHOTS,name+'.png')});
};
try{
  await withPage({script:'window.seekFrame=async()=>{}',job:{scene:{width:1440,height:900}}},async({page})=>{
    const errors=[];
    page.on('pageerror',e=>{errors.push(e.message);console.error(e.message);});
    page.setDefaultTimeout(18000);
    const turns=()=>fs.readFileSync(log,'utf8').trim().split('\n').map(JSON.parse).filter(t=>t.prompt);
    const send=async text=>{
      await page.$eval('#aiPrompt',(n,text)=>{n.value=text;n.dispatchEvent(new Event('input'));},text);
      await page.click('#aiRequest');
    };
    const done=()=>page.waitForFunction(()=>!document.querySelector('#aiMode')?.disabled);
    const accepted=async()=>{
      await done();
      await page.waitForFunction(()=>{const b=document.querySelector('#aiAccept');return b&&!b.hidden&&!b.disabled;});
    };
    const choose=async id=>{
      await page.waitForFunction(id=>[...document.querySelector('#agentPicker')?.options??[]].some(o=>o.value===id),{},id);
      await page.select('#agentPicker',id);
    };
    try{
      await page.evaluateOnNewDocument(()=>{
        const fetchOriginal=window.fetch;
        window.fetch=async(url,options)=>{
          const response=await fetchOriginal(url,options);
          if(url==='/ai-job'&&response.ok){
            const body=JSON.parse(options.body);
            const {question}=await response.clone().json();
            if(question?.id){
              window.questionJob=body.job;
              if(body.seenQuestion===question.id)window.repeatedKeys=Object.keys(question);
            }
          }
          return response;
        };
        Object.defineProperty(navigator,'clipboard',{value:{writeText:async text=>{window.invitation=text;}}});
      });
      await page.goto(editor.url);await page.waitForFunction(()=>window.vidbricks);
      const {version,vidbricksTestTag:tag}=JSON.parse(fs.readFileSync(path.join(root,'package.json')));
      const label=await page.$eval('#buildIdentity',n=>n.textContent.split(' · ')[0]);
      assert.equal(label,'VidBricks '+version+(tag?'-'+tag:''));
      await page.evaluate(()=>window.vidbricks.seek(26));
      await page.click('#hits [data-hit="scene:title"]:not(.outline)');
      await page.click('#assistant');
      await page.waitForSelector('#agentPicker option[value="offline"]');
      assert.equal(await page.$eval('#agentPicker',el=>el.value),'');
      assert(!fs.existsSync(log),'Opening the editor must not call an Agent');
      await snap(page,'agents');
      await page.evaluate(()=>[...document.querySelectorAll('#aiSheet .taskIdeas button')].find(b=>b.textContent==='AI 建议').click());
      assert.match(await page.$eval('#aiPrompt',n=>n.value),/只提建议/);
      assert(!fs.existsSync(log),'Clicking an idea should only populate the composer');
      await choose('offline');
      await page.waitForFunction(()=>[...document.querySelectorAll('#aiModel option')].some(o=>o.value==='local'));
      assert.equal(await page.$eval('#aiModel',el=>el.value),'local');
      assert.equal(await page.$eval('#aiThinking',el=>el.disabled),false);
      const title=text=>page.waitForFunction(text=>document.querySelector('[data-demo-title]')?.textContent===text,{},text);
      const acceptDesign=async()=>{
        await page.waitForSelector('#aiSheet .designApprove:enabled');
        assert.equal(await page.$('#agentQuestion[open]'),null);
        assert.ok(await page.$$eval('#aiSheet .designReview img',rows=>rows.filter(img=>img.naturalWidth>0).length>=2));
        await snap(page,'design-inline');
        if(process.env.VB_DESIGN_CAPTURE)await page.screenshot({path:process.env.VB_DESIGN_CAPTURE});
        await page.click('#aiSheet .designApprove:enabled');
        await accepted();
        await page.waitForSelector('#aiSheet .aiLog .designReview img');
      };
      const access=async mode=>page.select('#agentAccess',mode);
      const mode=()=>page.$eval('#agentAccess',n=>n.value);
      const lastParams=method=>fs.readFileSync(log,'utf8').trim().split('\n').map(JSON.parse).findLast(r=>r.method===method).params;
      await page.$eval('#agentPicker',n=>n.closest('details').open=true);
      await page.waitForSelector('#agentAccess',{visible:true});
      assert.equal(await mode(),'');
      await access('auto');
      await snap(page,'access');
      assert.match(await page.$eval('.agentConnection summary',n=>n.textContent),/帮我批准权限/);
      page.once('dialog',dialog=>dialog.dismiss());
      await access('full');
      assert.equal(await mode(),'auto');
      await page.$eval('#agentPicker',n=>n.closest('details').open=false);
      await send('把选中的标题改成第一版');await acceptDesign();await title('第一版');await snap(page,'first');
      assert.equal(turns().length,1);
      // Export exactly the candidate frame, without promoting it to the draft.
      await page.evaluate(()=>window.vidbricks.seekPreview(47));
      await page.click('#export');
      assert.equal(await page.$eval('#exportSource',n=>n.value),'preview');
      assert.match(await page.$eval('#format option[value=png]',n=>n.textContent),/47/);
      await page.select('#format','png');
      await page.click('#render');
      await page.waitForFunction(()=>['done','failed'].includes(document.querySelector('#export').dataset.task));
      assert.equal(await page.$eval('#export',n=>n.dataset.task),'done',await page.$eval('#delivery output',n=>n.textContent));
      const exported=fs.readdirSync(path.join(directory,'exports')).find(n=>n.endsWith('-f47.png')&&n.includes('-preview-'));
      assert(exported);
      assert(!fs.readFileSync(path.join(directory,'vidbricks-refine.json'),'utf8').includes('第一版'));
      const {prepare}=await load('runtime/host.mjs'),{still}=await load('runtime/delivery.mjs');
      const original=await prepare({directory,mode:'export'});
      const proof=fs.readFileSync(path.join(directory,'exports',exported));
      assert(!proof.equals(await still(original,47)));
      const values=original.job.values;
      values.content={...values.content,'scene:title':{...values.content?.['scene:title'],text:'第一版'}};
      assert(proof.equals(await still(original,47)));
      await page.click('#export');await page.click('#delivery form button');
      await page.evaluate(()=>window.vidbricks.seekPreview(26));
      await page.waitForFunction(()=>document.querySelector('#agentPicker').disabled);
      assert.equal(lastParams('thread/start').approvalsReviewer,'auto_review');
      assert.equal(lastParams('turn/start').approvalPolicy,'on-request');
      assert.equal(await mode(),'auto');
      page.once('dialog',dialog=>dialog.accept());
      await access('full');
      assert.equal(await mode(),'full');
      await send('接着改成第二版');await acceptDesign();await title('第二版');await snap(page,'second');
      assert(!fs.readFileSync(path.join(directory,'vidbricks-refine.json'),'utf8').includes('第一版'));
      assert.equal(turns().length,2);
      assert.equal(lastParams('thread/resume').sandbox,'danger-full-access');
      assert.equal(lastParams('turn/start').sandboxPolicy.type,'dangerFullAccess');
      assert.equal(lastParams('turn/start').approvalPolicy,'never');
      assert.equal(turns()[0].active,turns()[1].active);
      await page.click('#aiAccept');
      await title('第二版');
      assert(!fs.readFileSync(path.join(directory,'vidbricks-refine.json'),'utf8').includes('第二版'));
      await page.click('#assistant');
      await page.waitForFunction(()=>document.querySelector('#aiSheet')?.hidden);
      await page.click('#assistant');
      await page.waitForFunction(()=>document.querySelector('#agentPicker')?.disabled&&document.querySelector('#agentAccess')?.value==='full');
      await page.click('#aiNewChat');
      await page.waitForFunction(()=>document.querySelector('#agentPicker')&&!document.querySelector('#agentPicker').disabled);
      await page.waitForSelector('#agentPicker option[value="offline"]');
      assert.equal(await page.$eval('#agentPicker',el=>el.value),'','一次选择不能自动变成全局首选');
      await choose('offline');
      assert.equal(await mode(),'');
      await page.$eval('.agentPreference',n=>n.click());
      await page.waitForFunction(()=>document.querySelector('.agentPreference').textContent==='取消首选');
      await send('approve-outside');
      await page.waitForSelector('.agentConfirm');
      assert.equal(await page.$('#agentQuestion'),null);
      await snap(page,'approval');
      assert.match(await page.$eval('.agentConfirm',n=>n.innerText),/cat \/tmp\/vidbricks-approval-outside/);
      await page.click('.agentConfirm .primary');await done();
      await page.waitForFunction(()=>document.querySelector('.aiLog')?.textContent.includes('accept'));
      await page.click('#aiNewChat');
      await page.waitForFunction(()=>document.querySelector('#agentPicker')&&!document.querySelector('#agentPicker').disabled);
      await page.waitForFunction(()=>document.querySelector('#agentPicker').value==='offline');
      await page.$eval('.agentPreference',n=>n.click());
      await page.waitForFunction(()=>document.querySelector('.agentPreference').textContent==='设为首选');
      await choose('external');await send('交给原会话');
      await page.waitForSelector('#agentQuestion textarea[readonly]');await snap(page,'handoff');
      await page.waitForFunction(()=>window.repeatedKeys);
      assert.deepEqual(await page.evaluate(()=>window.repeatedKeys),['id']);
      for(const command of ['poll','answer','stop']){
        assert.equal(await page.evaluate(async command=>(await fetch('/ai-job',{method:'POST',headers:{'Content-Type':'application/json'},
          body:JSON.stringify({job:window.questionJob,viewer:crypto.randomUUID(),command:command==='poll'?undefined:command})})).ok,command),false);
      }
      const message=await page.$eval('#agentQuestion textarea[readonly]',n=>n.value);
      assert(message.includes('交给原会话')&&message.includes('studio_preview')&&message.includes('vb.mjs'));
      await page.click('#copyAgentTask');
      const short=await page.evaluate(()=>window.invitation);
      assert.match(short,/studio_task/);
      assert(!short.includes('vb.mjs')&&!short.includes(directory));
      const invite=JSON.parse(short.match(/\{[^}]+\}/)[0]);
      const {studio}=await load('src/app-plugin.mjs');
      const read=await studio.tool('studio_task',invite);
      assert.equal(read.content[0].text,'交给原会话');
      await page.waitForFunction(()=>document.querySelector('.handoffProgress strong')?.textContent.includes('已读取请求'));
      assert.match(await page.$eval('.handoffProgress',e=>e.innerText),/展示台标题/);
      const context=JSON.parse(read.content[1].text);
      assert.deepEqual(context.selection,['scene:title']);
      assert.equal(context.selectedLayers[0].name,'展示台标题');
      const reply=await studio.tool('studio_task',{...invite,tool:'studio_preview',args:{revision:context.revision,
        operations:[{id:'scene:title',op:'text',value:'来自外部工作稿'}]}});
      assert(!reply.isError);
      const frame=await studio.tool('studio_task',{...invite,tool:'video_pick',args:{source:'draft',frames:[26]}});
      assert(frame.content.some(row=>row.type==='image'));
      await page.waitForFunction(()=>document.querySelector('.handoffProgress img')?.naturalWidth>0);
      assert.match(await page.$eval('.handoffProgress',e=>e.innerText),/取帧 1 · 写入 1 · 工具错误 0/);
      await snap(page,'feedback');
      await page.type('#agentQuestion textarea:not([readonly])','来自外部会话');
      await page.click('#agentQuestion footer button.primary');await done();
      await accepted();
      await assert.rejects(studio.tool('studio_task',invite),/已结束/);
      await page.click('#aiAccept');
      await page.waitForFunction(()=>document.querySelector('[data-demo-title]')?.textContent==='来自外部工作稿');
      assert(!fs.readFileSync(path.join(directory,'vidbricks-refine.json'),'utf8').includes('来自外部工作稿'));
      await page.click('#aiSheet .close');
      await page.evaluate(()=>window.vidbricks.seek(26));
      await page.click('#hits [data-hit="scene:title"]:not(.outline)');
      await page.click('#hubShortcut');
      await page.evaluate(()=>[...document.querySelectorAll('#resourceHub button')].find(b=>b.textContent==='AI 提取').click());
      await page.waitForSelector('#agentExtract #utilityAgent option[value="external"]');
      assert.equal(await page.$eval('#agentExtract #utilityAgent',n=>n.value),'');
      await page.select('#agentExtract #utilityAgent','external');
      await page.type('#agentExtract textarea','提取弹性动画');
      await page.click('#agentExtract footer button.primary');
      await page.waitForSelector('#copyAgentTask');
      await page.click('#copyAgentTask');
      const utility=JSON.parse((await page.evaluate(()=>window.invitation)).match(/\{[^}]+\}/)[0]);
      const receipt=await studio.tool('studio_task',utility);
      assert.match(receipt.content[0].text,/提取弹性动画/);
      const target=JSON.parse(receipt.content[1].text);
      assert.equal(target.mode,'consult');
      assert.deepEqual(target.selection,['scene:title']);
      assert.equal(target.selectedLayers[0].name,'展示台标题');
      assert.equal(target.frame,26);
      assert.deepEqual(target.scope,{kind:'selection',ids:['scene:title']});
      await assert.rejects(studio.tool('studio_task',{...utility,tool:'studio_preview',args:{revision:target.revision}}),/咨询/);
      await page.click('#agentQuestion footer button.primary');
      assert.match(await page.$eval('#agentQuestion .warning',e=>e.textContent),/请粘贴结果/);
      const effect={name:'弹性回弹',duration:1,loop:false,strength:1,color:'#ffaa33',program:{x:['mul','p',12]}};
      await page.$eval('#agentQuestion textarea:not([readonly])',(n,v)=>n.value=v,JSON.stringify(effect));
      await page.click('#agentQuestion footer button.primary');
      await page.waitForSelector('#resourceEffect[open]');
      assert.match(await page.$eval('#resourceEffect header',e=>e.textContent),/弹性回弹/);
      assert(!fs.readFileSync(path.join(directory,'vidbricks-refine.json'),'utf8').includes('弹性回弹'));
      await assert.rejects(studio.tool('studio_task',utility),/已结束/);
      assert.equal(turns().length,2);
      assert.deepEqual(errors,[]);
      console.log('PASS · picker, pinned component, native resume, preview, apply, permission, app handoff and effect extraction');
    }catch(err){
      console.error(await page.evaluate(()=>[...document.querySelectorAll('#aiSheet,dialog[open]')].map(e=>e.innerText.slice(-300))));
      if(fs.existsSync(log))for(const row of fs.readFileSync(log,'utf8').trim().split('\n').map(JSON.parse))if(row.failure)console.error(row.failure);
      await snap(page,'failure');throw err;
    }
  });
}finally{await editor.close();fs.rmSync(temp,{recursive:true,force:true,maxRetries:3});}
