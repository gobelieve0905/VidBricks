// Full editor with isolated local protocol peers. No account or model required.
import assert from 'node:assert/strict';
import {checkImeKeys} from './ime-keys.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {addEdition} from '../src/editions.mjs';
const home=fs.mkdtempSync(path.join(os.tmpdir(),'vb-chat-input-'));
process.env.VIDBRICKS_HOME=home;
delete process.env.VIDBRICKS_AGENT;
delete process.env.VIDBRICKS_PI;
const {startEditor}=await import('../editor.mjs');
const {history}=await import('../assistant.mjs');
const {withPage}=await import('../../scripts/render/browser.mjs');
const {linkAgent}=await import('../../src/agent-catalog.mjs');
const fixture=fileURLToPath(new URL('../../test/native-client-fixture.mjs',import.meta.url));
const log=path.join(home,'events');
let editor;
try{
  for(const [protocol,extra] of [['claude'],['codex'],['acp'],['acp','--v2']]){
    const id='local-'+protocol+(extra?'2':'');
    linkAgent({id,name:id,protocol,command:process.execPath,args:[fixture,protocol,log,'--capture-input',...extra?[extra]:[]]});
  }
  const directory=path.join(home,'editor');
  fs.cpSync(new URL('../../starter/',import.meta.url),directory,{recursive:true,filter:x=>path.basename(x)!=='.vidbricks'});
  const file=path.join(directory,'vidbricks-project.json');
  const manifest=JSON.parse(fs.readFileSync(file));
  const variant=addEdition({manifest},manifest.compositions[0].id,'variant','短版');
  fs.writeFileSync(file,JSON.stringify(variant.doc.manifest));
  editor=await startEditor({directory,hotfixes:{current:()=>undefined}});
  await withPage({script:'window.seekFrame=async()=>{}',job:{scene:{width:1480,height:960}}},async({page})=>{
    page.setDefaultTimeout(12000);
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    const snap=async name=>{
      if(process.env.VB_SCREENSHOTS)await page.screenshot({path:path.join(process.env.VB_SCREENSHOTS,name+'.png')});
    };
    const fill=text=>page.$eval('#aiPrompt',(n,t)=>{n.value=t;n.dispatchEvent(new Event('input'));},text);
    async function choose(protocol){
      const id='local-'+protocol;
      await page.waitForSelector('#agentPicker:enabled option[value="'+id+'"]');
      await page.select('#agentPicker',id);
      await page.waitForFunction(id=>document.querySelector('#agentPicker:enabled')?.value===id&&
        !document.querySelector('#aiModel[aria-busy=true]'),{},id);
      await page.select('#aiMode','consult');
      assert.equal(await page.$eval('#agentPicker',n=>n.value),id);
    }
    const send=async text=>{await fill(text);await page.click('#aiRequest');await page.waitForSelector('#aiMode:disabled');};
    const done=async()=>page.waitForSelector('#aiMode:enabled');
    const fresh=async()=>{await page.click('#aiNewChat');await page.waitForSelector('#agentPicker:enabled');};
    const historyScenario=options=>page.evaluate(({tie,delay,legacy,hold})=>{
      window.restoreHistory?.();
      const original=window.fetch,session=document.querySelector('#aiSession').value;
      window.restoreHistory=()=>{window.fetch=original;};
      window.savedReads=0;
      const paused=hold&&new Promise(resolve=>window.resumeHistory=resolve);
      window.fetch=async(url,options)=>{
        const response=await original(url,options);
        if(url!=='/ai'||!response.ok)return response;
        const request=JSON.parse(options.body);
        if(request.session!==session||request.action!=='history'&&!(legacy&&request.live))return response;
        if(paused)await paused;
        const data=await response.json();
        if(legacy)delete data.turnRef;
        if(data.turns?.some(t=>!t.running)){
          if(delay&&!window.savedReads++)return Response.json({historyUnavailable:true,turns:[]});
          for(const turn of data.turns){
            if(legacy)delete turn.turnRef;
            if(tie)turn.at=data.turns[0].at;
            if(delay)turn.at=0;
          }
        }
        return Response.json(data);
      };
    },options);
    try{
      await page.goto(editor.url);await page.waitForFunction(()=>window.vidbricks);await page.click('#assistant');
      for(const [agent,request,text] of [
        ['codex','stream-ok','    drawHeading()\n    drawDetails()  \n'],
        ['claude','stream-split','\n\t不要把“静音”做成操作\n  这行是字幕  '],
        ['acp2','stream-lesson','  Keep the last cue\n\tLeave a pause\n\n']
      ]){
        await choose(agent);await send(request);
        await page.waitForSelector('#aiSend:enabled',{visible:true});
        const blank=' \t\n';
        await fill(blank);await page.click('#aiSend');
        assert.equal(await page.$eval('#aiPrompt',n=>n.value),blank);
        const offset=fs.readFileSync(log,'utf8').length;
        await fill(text);
        await checkImeKeys(page,'#aiPrompt');
        assert.equal(await page.$eval('#aiSend',n=>n.textContent),agent==='codex'?'追加到本轮':'追加到会话');
        await snap(agent+'-add');
        await page.click('#aiSend');await done();
        const rows=fs.readFileSync(log,'utf8').slice(offset).trim().split('\n').map(JSON.parse);
        const updates=rows.filter(e=>['turn/steer','user','session/prompt'].includes(e.method)).map(({params:p})=>
          (p.input??p.message?.content??p.prompt)[0].text);
        assert.deepEqual(updates,[text]);
        const saved=history(directory).at(-1);
        assert.deepEqual(saved.updates,[text]);
        assert.equal(saved.prompt,request+'\n'+text);
        await page.waitForFunction(t=>[...document.querySelectorAll('.aiLog .aiAnswer')].some(n=>n.innerText.includes(t)),{},text.trim().split('\n')[0]);
        assert.equal(await page.$eval('#aiPrompt',n=>n.value),'');
        assert.equal(await page.$('.aiReturned textarea'),null);
        await fresh();
      }
      // Lose a native receipt or the local HTTP acknowledgement while a
      // user is already working on a different draft in the same composer.
      for(const [agent,request,update,next] of [
        ['codex','stream-wrong','  原样保留：\n    drawSky()  \n','新的片头草稿'],
        ['claude','stream-split','\n\t讲解时留出停顿\n','']
      ]){
        await choose(agent);await send(request);
        await page.waitForSelector('#aiSend:enabled',{visible:true});
        const session=await page.$eval('#aiSession',n=>n.value);
        const offset=fs.readFileSync(log,'utf8').length;
        await page.evaluate(drop=>{
          const fetch=window.fetch;
          window.fetch=async(url,options)=>{
            if(url!=='/ai'||JSON.parse(options.body).action!=='steer')return fetch(url,options);
            window.fetch=fetch;
            await new Promise(resolve=>window.releaseUpdate=resolve);
            const response=await fetch(url,options);
            if(drop)throw new TypeError('Acknowledgement lost');
            return response;
          };
        },!next);
        await fill(update);await page.click('#aiSend');
        await page.waitForFunction(()=>!!window.releaseUpdate);
        if(next)await fill(next);
        else{
          await page.click('#aiMore');
          await page.evaluate(()=>[...document.querySelectorAll('.aiQuick button')].find(b=>b.textContent.includes('附加当前帧')).click());
        }
        await page.evaluate(()=>{window.releaseUpdate();delete window.releaseUpdate;});
        await done();
        assert.equal(await page.$eval('#aiPrompt',n=>n.value),next);
        const card='.aiReturned .aiUnsaved';
        await page.waitForSelector(card+' textarea',{visible:true});
        assert.equal(await page.$eval(card+' textarea',n=>n.value),update);
        assert.equal(await page.$('.queueRow'),null);
        assert.match(await page.$eval(card,n=>n.textContent),/未确认/);
        await page.click(card+' .restoreUpdate');
        assert.equal(await page.$eval('#aiPrompt',n=>n.value),next);
        assert.equal(await page.$eval(card+' textarea',n=>n.value),update);
        if(!next)assert(await page.$('.aiChips [data-inline-image]'));
        assert(await page.$eval(card,n=>n.clientWidth>=200&&n.scrollWidth<=n.clientWidth+1));
        if(process.env.VB_SCREENSHOTS)await (await page.$('#aiPanel')).screenshot({path:path.join(process.env.VB_SCREENSHOTS,agent+'-unconfirmed.png')});
        await fresh();
        assert.equal(await page.$(card),null);
        assert.equal(await page.$eval('#aiPrompt',n=>n.value),'');
        await page.locator('.chatRow[data-session="'+session+'"]').click();
        await page.waitForSelector(card+' textarea',{visible:true});
        await page.waitForSelector('.aiLog article');
        await historyScenario({hold:true});
        if(!next)await page.setViewport({width:1080,height:690});
        await page.click('#aiSheet .close');await page.click('#assistant');
        await page.waitForSelector(card+' textarea',{visible:true});
        assert.equal(await page.$eval(card+' textarea',n=>n.value),update);
        await page.evaluate(deny=>Object.defineProperty(navigator,'clipboard',{configurable:true,
          value:{writeText:async text=>{if(deny)throw Error('clipboard blocked');window.copied=text;}}}),!next);
        await page.focus(card+' button');await page.keyboard.press('Enter');
        if(next)await page.waitForFunction(()=>window.copied);
        else await page.waitForFunction(()=>document.activeElement===document.querySelector('.aiReturned textarea'));
        const dismiss=card+' .dismissUpdate';
        const point=await page.$eval(dismiss,n=>{
          const box=n.getBoundingClientRect();
          return [box.left+box.width/2,box.top+box.height/2];
        });
        await page.mouse.move(...point);
        assert.equal(await page.$('.aiLog article'),null);
        await page.evaluate(()=>{window.resumeHistory();window.restoreHistory();});
        await page.waitForSelector('.aiLog article');
        assert(await page.$eval(dismiss,(n,p)=>document.elementFromPoint(...p)===n,point),
          'Loading history moved the action under the pointer');
        if(next){
          assert.equal(await page.evaluate(()=>window.copied),update);
          await fill('');await page.click(card+' .restoreUpdate');
          assert.equal(await page.$eval('#aiPrompt',n=>n.value),update);
        }else{
          assert(await page.$eval(card+' textarea',n=>n.selectionStart===0&&n.selectionEnd===n.value.length));
          for(const confirm of [false,true]){
            let asked=false;
            page.once('dialog',d=>{asked=true;return confirm?d.accept():d.dismiss();});
            await page.mouse.click(...point);
            if(!confirm)assert.equal(await page.$eval(card+' textarea',n=>n.value),update);
            else await page.waitForSelector(card,{hidden:true});
            assert(asked,'Removing an unconfirmed update must prompt first');
          }
          assert.equal(await page.$eval('#aiPrompt',n=>n.value),'');
          assert(await page.$('.aiChips [data-inline-image]'));
          await page.setViewport({width:1480,height:960});
        }
        assert.equal(await page.$(card),null);
        const submissions=fs.readFileSync(log,'utf8').slice(offset).trim().split('\n').map(JSON.parse)
          .filter(e=>['user','turn/steer','turn/start','session/prompt'].includes(e.method));
        assert.equal(submissions.length,1);
        await fresh();
      }
      await choose('codex');await send('stream-ok');
      await page.waitForSelector('#aiSend:enabled',{visible:true});
      const before=fs.readFileSync(log,'utf8').length;
      await page.evaluate(()=>{
        const fetch=window.fetch;
        window.fetch=(url,options)=>{
          if(url!=='/ai'||JSON.parse(options.body).action!=='steer')return fetch(url,options);
          window.fetch=fetch;
          return Promise.resolve(Response.json({settled:true}));
        };
      });
      await fill('留足片尾');await page.click('#aiSend');
      await page.waitForSelector('.aiReturned textarea',{visible:true});
      assert.match(await page.$eval('.aiReturned',n=>n.textContent),/补充未发送/);
      assert.equal(await page.$eval('#aiPrompt',n=>n.value),'');
      await page.click('#aiRequest');await done();
      assert.equal(await page.$eval('.aiReturned textarea',n=>n.value),'留足片尾');
      assert(!fs.readFileSync(log,'utf8').slice(before).includes('留足片尾'));
      await fresh();
      await choose('acp');
      const countRequests=()=>fs.readFileSync(log,'utf8').trim().split('\n').map(JSON.parse)
        .filter(row=>row.method==='session/prompt').length;
      const beforeAttachment=countRequests();
      await page.click('#aiMore');
      await page.evaluate(()=>[...document.querySelectorAll('.aiQuick button')].find(b=>b.textContent.includes('附加当前帧')).click());
      const inline='.aiChips [data-inline-image]';
      assert.equal(await page.$eval(inline,b=>b.ariaPressed),'false');
      await page.click(inline);
      await send('核对当前帧里的图形');
      await done();
      await page.waitForFunction(()=>document.querySelector('.aiLog')?.innerText.includes('正文未发送'));
      assert.equal(countRequests(),beforeAttachment);
      assert.equal(await page.$eval('#aiPrompt',n=>n.value),'核对当前帧里的图形');
      assert.equal(await page.$eval(inline,b=>b.ariaPressed),'true');
      await page.click(inline);
      await page.click('#aiRequest');
      await page.waitForFunction(()=>document.querySelector('.aiLog')?.innerText.includes('随正文附图 0/1'));
      assert.equal(countRequests(),beforeAttachment+1);
      await done();await fresh();
      await choose('acp');await send('product-form');
      await page.waitForSelector('.questionForm');
      assert.equal(await page.$eval('#aiSend',n=>n.disabled),true);
      assert.equal(await page.$eval('#aiSend',n=>n.getClientRects().length),0);
      await page.type('.questionForm input','3');await snap('acp-form');
      await page.click('#aiSheet .close');
      assert.equal(await page.$('.questionForm'),null);
      await page.waitForSelector('#assistant[data-activity=waiting]');
      const pending=countRequests();
      await page.click('#assistant');
      assert.equal(await page.$eval('.questionForm input',n=>n.value),'3');
      assert.equal(countRequests(),pending);
      // Two successive replies can share a timestamp. Only the originating
      // turn may display the local form, including after we switch chats.
      await historyScenario({tie:true});
      await fill('observe');await page.click('#aiQueueSend');
      await page.waitForSelector('.queueRow');
      await page.click('.agentReplyActions .primary');
      await page.waitForFunction(()=>document.querySelectorAll('.aiLog article').length>=2&&!document.querySelector('#aiMode').disabled);
      const replies=()=>page.$$eval('.aiLog article',rows=>rows.map(row=>row.querySelectorAll('.agentExchange').length));
      assert.deepEqual(await replies(),[1,0]);
      const events=fs.readFileSync(log,'utf8').trim().split('\n').map(JSON.parse);
      const last=events.filter(e=>e.method==='session/prompt').slice(-2);
      assert.equal(last.length,2);
      const pair=history(directory).slice(-2);
      assert.ok(pair.every(t=>t.turnRef&&!JSON.stringify(last).includes(t.turnRef)));
      assert.notEqual(pair[0].turnRef,pair[1].turnRef);
      assert.equal(last[0].params.sessionId,last[1].params.sessionId);
      assert.match(last[1].params.prompt[0].text,/^observe/);
      const previous=await page.$eval('#aiSession',n=>n.value);
      const unsent='只保留在本地的注释';
      await fill(unsent);
      await page.$eval('#aiForkDraft',b=>b.click());
      await page.waitForFunction(id=>document.querySelector('#aiSession').value!==id&&
        !document.querySelector('#agentPicker').disabled,{},previous);
      assert.equal(await page.$eval('#aiPrompt',n=>n.value),'');
      assert.equal(countRequests(),pending+1);
      const offset=fs.readFileSync(log,'utf8').length;
      await choose('claude');await send('检查图层数量');await done();
      const submitted=fs.readFileSync(log,'utf8').slice(offset);
      const prompts=submitted.trim().split('\n').map(JSON.parse).filter(row=>typeof row.prompt==='string');
      assert.deepEqual(prompts.map(row=>row.prompt.split('\n')[0]),['检查图层数量']);
      assert.ok(!submitted.includes(unsent)&&!submitted.includes('product-form')&&!submitted.includes(last[0].params.sessionId));
      await page.click('.chatRow[data-session="'+previous+'"]');
      await page.waitForFunction(value=>document.querySelector('#aiPrompt')?.value===value,{},unsent);
      await page.waitForSelector('.aiLog article:nth-of-type(2)');
      assert.deepEqual(await replies(),[1,0]);
      await fresh();
      await choose('codex');await send('native-network');
      await page.click('#assistant');
      await page.waitForSelector('#assistant[data-activity=waiting]');
      assert.equal(await page.$('.permissionDecisions'),null);
      await snap('codex-waiting');
      await page.click('#assistant');
      await page.waitForSelector('.permissionDecisions');
      assert.equal(await page.$('#agentQuestion'),null);
      assert.equal((await page.$$('.permissionDecisions button')).length,3);
      assert.equal(await page.evaluate(()=>document.activeElement.closest('.permissionDecisions')===null),true);
      const waiting=await page.$eval('#aiSession',n=>n.value);
      await fresh();await fill('新会话自己的草稿');
      await page.waitForSelector('.chatRow[data-waiting]',{visible:true});
      assert.equal(await page.$eval('.chatRow[data-waiting]',b=>b.dataset.session),waiting);
      assert.equal(await page.$('.permissionDecisions'),null);
      await page.click('.chatRow[data-waiting]');
      await page.waitForSelector('.permissionDecisions');
      assert.equal(await page.$eval('#aiPrompt',n=>n.value),'');
      await snap('codex-permission');
      await page.click('.permissionDecisions button:first-child');await done();await fresh();
      await choose('claude');await historyScenario({legacy:true});await send('claude-permission');
      await page.waitForSelector('.permissionDecisions');
      assert.match(await page.$eval('.permissionDecisions',n=>n.innerText),/guide.md/);
      await snap('claude-permission');
      await page.click('.permissionDecisions button:last-child');await done();
      await page.waitForSelector('.aiLog article .agentExchange');
      assert.deepEqual(await replies(),[1]);
      await fresh();
      await choose('claude');await send('choose-shots');
      await page.waitForSelector('.questionChoices input[type=radio]');
      await page.click('.questionChoices label');await page.click('.agentReplyActions .primary');
      await page.waitForSelector('.questionChoices input[type=checkbox]');
      await page.click('.questionChoices label');await page.click('.questionChoices label:nth-of-type(2)');
      await snap('claude-multi');await page.click('.agentReplyActions .primary');
      // A delayed or older clock is not evidence of a different conversation.
      // Lose the first post-turn read as well, then recover without resending.
      await historyScenario({delay:true});
      await page.waitForSelector('.questionReview');await page.click('.agentReplyActions .primary');await done();
      await page.waitForSelector('.aiLog article .agentExchange');
      assert.deepEqual(await replies(),[1]);
      assert.ok(await page.evaluate(()=>window.savedReads>=2));
      await page.evaluate(()=>window.restoreHistory());
      // Reload on a different edition while the native peer awaits a real
      // response. Only the original edition may surface the controls.
      const edition=async key=>{
        await page.click('#production');
        await page.click('[data-page=variant]');
        await page.click('[data-edition="'+key+'"]');
        await page.click('#editEdition');
        await page.waitForSelector('#aiSheet[hidden]');
      };
      page.on('dialog',dialog=>dialog.type()==='beforeunload'?dialog.accept():dialog.dismiss());
      const requestCount=()=>fs.readFileSync(log,'utf8').trim().split('\n').map(JSON.parse)
        .filter(row=>['session/prompt','turn/start'].includes(row.method)).length;
      for(const [client,text,form,origin,other,label] of [
        ['acp','product-form','.questionForm','master',variant.item.id,'母版'],
        ['codex','native-network','.permissionDecisions',variant.item.id,'master','短版']
      ]){
        if(origin!=='master'){await edition(origin);await page.click('#assistant');}
        await fresh();await choose(client);await send(text);
        await page.waitForSelector(form,{visible:true});
        const count=requestCount(),session=await page.$eval('#aiSession',n=>n.value);
        await edition(other);
        await page.reload();
        await page.waitForFunction(()=>window.vidbricks&&document.querySelector('#assistant').dataset.activity==='waiting');
        assert.equal(await page.$(form),null);
        assert.equal(await page.$eval('#aiSheet',n=>n.hidden),true);
        assert.ok((await page.$eval('#assistant',n=>n.title)).includes(label));
        await page.click('#assistant');
        await page.waitForSelector('#aiPrompt:enabled');
        assert.equal(await page.$(form),null);
        assert.notEqual(await page.$eval('#aiSession',n=>n.value),session);
        await fill('当前版本的草稿');
        await edition(origin);
        await page.click('#assistant');
        await page.waitForSelector(form,{visible:true});
        assert.equal(await page.$eval('#aiSession',n=>n.value),session);
        assert.equal(await page.$eval('#aiPrompt',n=>n.value),'');
        assert.equal(requestCount(),count);
        if(client==='acp'){
          await page.type('.questionForm input','3');await page.click('.agentReplyActions .primary');
        }else await page.click('.permissionDecisions button:last-child');
        await done();
        assert.equal(requestCount(),count);
        await page.waitForSelector('.aiLog article .agentExchange');
        assert.deepEqual(await replies(),[1]);
        await edition(other);await page.click('#assistant');
        assert.equal(await page.$eval('#aiPrompt',n=>n.value),'当前版本的草稿');
        if(other!=='master'){await edition('master');await page.click('#assistant');}
      }
      assert.deepEqual(errors,[]);
      console.log('PASS · Codex, Claude Code, ACP v1/v2 editor conversations and native input');
    }catch(error){
      console.error(errors,await page.$eval('#aiSheet',n=>n.innerText.slice(-450)));
      await snap('input-failed');throw error;
    }
  });
}finally{
  await editor?.close();
  fs.rmSync(home,{recursive:true,force:true});
}
