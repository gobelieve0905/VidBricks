import './offline-environment.mjs';
import {copyStarter} from '../../test/starter-fixture.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const out=fs.mkdtempSync(path.join(os.tmpdir(),'vb-ai-flow-'));
console.log(out);
process.env.VIDBRICKS_HOME=out;
const {withPage}=await import('../../scripts/render/browser.mjs');
const {prepare}=await import('../host.mjs');
// The fixed operations below use the historical refinement envelope. Its
// offline dispatcher cannot launch a native client, even on a developer Mac.
const {assistant}=await import('../../test/legacy/runtime/assistant.mjs');
const {startEditor}=await import('../editor.mjs');
const directory=path.join(out,'fixture');
copyStarter(directory);
const editor=await startEditor({directory,hotfixes:{current:()=>undefined}});
const state=await prepare({directory});
const title='scene:title',payloads=[];
try{
  await withPage({script:'window.seekFrame=async()=>{}',job:{scene:{width:1500,height:905}}},async({page})=>{
    const errors=[];
    page.on('pageerror',e=>{errors.push(e.message);console.log(e.message);});
    page.setDefaultTimeout(12000);
    // Exercise the current editor, proposal validator and isolated renderer.
    await page.exposeFunction('mockAssistant',async body=>{
      const invoke=async({prompt,images})=>{
        const data=JSON.parse(prompt.split('\n').at(-1));
        payloads.push(data);
        if(body.action==='consult'){
          assert.equal(images[0].mimeType,'image/png');
          return JSON.stringify({answer:'可以缩短标题。'});
        }
        const op=body.prompt.includes('颜色')?{op:'color',id:title,value:'#FCC870'}:
          {op:'text',id:title,value:body.prompt.includes('再短')?'上新':'春日上新'};
        return JSON.stringify({operations:[op]});
      };
      return assistant({directory,state,signal:new AbortController().signal,invoke},body);
    });
    await page.evaluateOnNewDocument(()=>{
      const original=window.fetch.bind(window);
      window.fetch=async(url,options)=>{
        if(url!=='/ai')return original(url,options);
        const body=JSON.parse(options.body);
        if(body.action==='agents'||body.action==='chooseAgent')return Response.json({
          agents:[{id:'fixture',protocol:'acp',name:'Offline',available:true,identity:'fixture'}],preferred:'fixture',apps:[]});
        if(body.action==='models'||body.action==='inspectAgent')return Response.json({status:'ready',models:[{id:'fixture',provider:'mock'}]});
        if(['refine','consult'].includes(body.action)){
          if(window.holdRequest){
            window.pendingScope=body.scope;
            await new Promise(resolve=>window.finishRequest=resolve);
            options.signal.throwIfAborted();
          }
          return Response.json(await window.mockAssistant(body));
        }
        if(['history','checkpoint','versions'].includes(body.action))return original(url,options);
        throw Error('Unexpected offline test action: '+body.action);
      };
      window.confirmations=[];
      window.confirm=message=>{window.confirmations.push(message);return !!window.approve;};
    });
    const shot=name=>page.screenshot({path:path.join(out,name+'.png')});
    const open=async()=>{
      await page.goto(editor.url);await page.waitForFunction(()=>window.vidbricks);
      await page.evaluate(()=>window.vidbricks.seek(26));
      await page.click('#hits [data-hit="scene:title"]:not(.outline)');
      await page.click('#assistant');
    };
    const send=async(text,append=false,preview=true)=>{
      await page.$eval('#aiPrompt',(n,{text,append})=>{n.value=(append?n.value:'')+text;n.dispatchEvent(new Event('input'));},{text,append});
      await page.click('#aiRequest');
      await page.waitForFunction(()=>!document.querySelector('#aiMode').disabled);
      assert.equal(await page.$eval('#aiAccept',el=>el.hidden||el.disabled),!preview);
    };
    const headline=()=>page.$eval('[data-demo-title]',e=>e.textContent);
    const compose=async text=>{
      await page.$eval('#aiPrompt',(n,text)=>{
        n.value=text;n.dispatchEvent(new Event('input'));n.setSelectionRange(2,6,'backward');
      },text);
      return [text,2,6,'backward'];
    };
    const draftState=()=>page.$eval('#aiPrompt',n=>[n.value,n.selectionStart,n.selectionEnd,n.selectionDirection]);
    const warning=()=>page.$eval('.aiConflict',e=>!e.hidden);
    try{
      await open();
      await page.evaluate(()=>{
        const n=document.querySelector('#panel').shadowRoot.querySelector('[data-field=text]');
        n.value='春季新品展厅';n.dispatchEvent(new Event('change',{bubbles:true}));
      });
      assert.equal(await warning(),false);
      await page.focus('#aiPrompt');
      await page.keyboard.sendCharacter('@展示台标题');
      await page.waitForSelector('#aiMentions button',{visible:true});
      await shot('mention');await page.keyboard.press('Enter');
      await page.click('#aiMore');
      await page.click('#aiAttachMedia');
      await page.click('.chatFile button');
      await page.keyboard.sendCharacter('@镜头');
      await page.click('#aiMentions button');
      await send('只改颜色，不要改动其他元素',true);
      assert.deepEqual(payloads.at(-1).references.map(r=>r.type),['layer','asset','shot']);
      assert.equal(payloads.at(-1).scope.kind,'range');
      assert.equal(payloads.at(-1).references[0].id,title);
      assert.deepEqual(payloads.at(-1).scope.ids,[title]);
      assert.equal(await warning(),false);
      // Cancelling a request to revise must keep both the preview and draft.
      const another=await compose('   拍下一场\n先不改配乐  ');
      await page.click('.briefReview>summary');
      await page.click('.briefReview details>summary');
      await page.waitForSelector('.briefReview details small',{visible:true});
      assert.ok(await page.$eval('.briefReview',n=>n.scrollHeight<=n.clientHeight+1&&n.scrollWidth<=n.clientWidth+1));
      assert.doesNotMatch(await page.$eval('.briefReview',n=>n.textContent),/保留项冲突|需要确认|未核实落实情况/);
      assert.match(await page.$eval('.briefReview',n=>n.textContent),/只改颜色.*scene:title.*不要改动其他元素/s);
      await page.click('.briefReview .allChanges');
      assert.ok(await page.$eval('.aiImpact',n=>n.open&&n.firstElementChild===document.activeElement));
      await page.click('.briefReview button');
      await page.waitForSelector('#aiDraftReuse[open]');
      await page.keyboard.press('Escape');
      await page.waitForSelector('#aiDraftReuse',{hidden:true});
      assert.deepEqual(await draftState(),another);
      assert.equal(await page.$eval('#aiAccept',n=>n.disabled||n.hidden),false);
      await compose('');
      await page.click('#aiAccept');
      assert.deepEqual(await page.evaluate(()=>window.confirmations),[]);
      await page.evaluate(()=>{window.holdRequest=true;});
      await page.$eval('#aiPrompt',n=>{n.value='标题更简短';n.dispatchEvent(new Event('input'));});
      await page.click('#aiRequest');
      await page.waitForFunction(()=>window.finishRequest!==undefined);
      assert.deepEqual(await page.evaluate(()=>window.pendingScope.ids),[title]);
      await page.click('#viewport',{offset:{x:5,y:5}});
      await page.click('#hits [data-hit="cards:a:tile"]:not(.outline)');
      await page.type('#aiPrompt','下一轮草稿');
      await page.keyboard.down('Shift');await page.keyboard.press('Enter');await page.keyboard.up('Shift');
      await page.$eval('#aiPrompt',n=>n.dispatchEvent(new CustomEvent('resources',{detail:[{type:'layer',key:'cards:a:tile'}]})));
      const draft=await page.$eval('#aiPrompt',n=>n.value);
      assert.match(draft,/下一轮草稿\n@【图层/);
      await page.evaluate(()=>{window.holdRequest=false;window.finishRequest();});
      await page.waitForFunction(()=>!document.querySelector('#aiMode').disabled);
      assert(await page.$eval('#aiAccept',n=>!n.hidden&&!n.disabled));
      assert.equal(await page.$eval('#aiPrompt',n=>n.value),draft);
      assert.deepEqual(payloads.at(-1).conversation,[]);
      assert.match(await page.$eval('.aiThreadBar strong',n=>n.textContent),/· 2$/);
      await page.$eval('#aiPrompt',n=>{n.value='';n.dispatchEvent(new Event('input'));});
      assert.equal(await headline(),'春日上新');
      assert.equal(await warning(),true);
      await page.click('#aiBefore');assert.equal(await headline(),'春季新品展厅');
      await page.click('#aiAfter');assert.equal(await headline(),'春日上新');
      // Clearing the draft leaves the new selection intact. Switching back
      // to the preview's title is an explicit choice.
      assert.match(await page.$eval('.aiChips',n=>n.textContent),/金色卡片/);
      await page.click('.aiChips [data-previous-scope]');
      assert.match(await page.$eval('.aiChips',n=>n.textContent),/展示台标题/);
      await send('再短一点');
      assert.equal(await headline(),'上新');
      assert.deepEqual(payloads.at(-1).scope.ids,[title]);
      assert.equal(payloads.at(-1).objects[0].content.text,'春日上新');
      assert.deepEqual(payloads.at(-1).conversation,[]);
      assert.match(await page.$eval('.aiThreadBar strong',n=>n.textContent),/· 3$/);
      const versions='.versionList button';
      assert.equal(await page.$$eval(versions,nodes=>nodes.length),2);
      await page.click(versions+':first-child');
      assert.equal(await headline(),'春日上新');
      await page.click(versions+':last-child');
      assert.equal(await headline(),'上新');
      await shot('review');
      await page.click('#play');
      await page.waitForFunction(()=>window.vidbricks.playback().frame>27);
      await page.evaluate(()=>window.vidbricks.pause());
      assert.equal(await headline(),'上新');
      await page.evaluate(()=>window.vidbricks.seek(26));
      const unsent=await compose('  下一条要求\n  调整镜头时长，保持字号。  ');
      await page.click('#aiBack');assert.equal(await headline(),'春日上新');
      assert.deepEqual(await draftState(),unsent);
      await page.click('#aiAccept');assert.equal(await page.evaluate(()=>window.confirmations.length),1);
      await page.click('#aiDiscard');assert.equal(await headline(),'春季新品展厅');
      assert.deepEqual(await draftState(),unsent);
      await page.click('#save');await page.waitForFunction(()=>document.querySelector('#status').textContent==='已保存');
      await open();
      await send('标题能再短一点吗？');assert.equal(await warning(),true);
      await page.evaluate(()=>window.approve=true);
      await page.click('#aiAccept');
      // The preview already shows the new text. Wait for the protected checkpoint
      // and the draft change to finish before submitting the next turn.
      await page.waitForFunction(()=>document.querySelector('#aiAccept')?.hidden);
      assert.equal(await headline(),'上新');
      await send('改回长一点');assert.equal(await warning(),false);
      await page.click('#aiDiscard');
      assert.equal((await draftState())[0],'改回长一点');
      const independent=await compose('留着这段旁白\n   不调整字幕');
      const prior=payloads.length;
      await page.click('#aiMore');
      assert.deepEqual(await page.$eval('#aiLocalUndo',b=>[b.ariaLabel,!!b.getClientRects().length,b.disabled]),
        ['撤回应用',true,false]);
      await page.click('#aiLocalUndo');
      assert.equal(await headline(),'春季新品展厅');
      assert.equal(payloads.length,prior);
      assert.deepEqual(await draftState(),independent);
      await send('再短一点');assert.equal(await warning(),true);
      await page.click('#aiNewChat');assert.equal(await headline(),'春季新品展厅');
      await page.click('#aiMore');await page.click('#aiAttachFrame');
      await send('只分析，你觉得这个标题怎么样？',false,false);
      await page.waitForFunction(()=>document.querySelector('.aiLog').textContent.includes('可以缩短标题'));
      assert.equal(await headline(),'春季新品展厅');
      assert.equal(await page.$eval('#aiAccept',n=>n.hidden),true);
      assert.equal(payloads.at(-1).attachedFrame,26);
      await page.focus('#aiPrompt');await page.keyboard.sendCharacter('@展示台标题');
      await page.waitForSelector('#aiMentions button',{visible:true});
      await page.keyboard.press('Enter');
      const layer=await page.$eval('#aiPrompt',n=>n.value.trim());
      assert.match(layer,/^@【/);
      const before='  标题\n',after='\t\n旁白\n  ';
      await compose(before+layer+after);
      await page.$eval('#aiPrompt',(n,i)=>n.setSelectionRange(i,i),before.length+1);
      await page.click('.aiChips [data-mention-role] + button');
      assert.deepEqual((await draftState()).slice(0,3),[before+after,before.length,before.length]);
      assert.equal(await page.evaluate(()=>document.activeElement.id),'aiPrompt');
      assert.deepEqual(errors,[]);
      console.log('PASS multi-turn, references, rendered A/B, conflict-only confirmation, persistence, undo');
    }catch(err){
      console.log(await page.evaluate(()=>document.querySelector('#aiSheet')?.innerText?.slice(-500)));
      await shot('failure');throw err;
    }
  });
}finally{await editor.close();fs.rmSync(out,{recursive:true,force:true});}
