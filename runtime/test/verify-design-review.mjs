// Exercise the real job poller, conversation and browser decoder. No model,
// network, live editor, user profile or project media are involved.
import assert from 'node:assert/strict';
import path from 'node:path';
import {launch} from 'puppeteer-core';
import {build} from 'esbuild';
import {shellPath} from '../../scripts/render/prepare.mjs';
import {interactions} from '../../src/agent-interactions.mjs';

const executablePath=process.env.VIDBRICKS_TEST_SHELL||shellPath();
assert.match(path.basename(executablePath??''),/^chrome-headless-shell(?:\.exe)?$/);
const source=path.resolve(import.meta.dirname,'../src/editor');
const bundle=await build({stdin:{resolveDir:source,contents:`
  export {aiConversation} from './ai-conversation.mjs';
  export {aiService} from './assistant-service.mjs';
  export {interaction,designMessage} from './agent-controls.mjs';
`},bundle:true,write:false,globalName:'testUI',platform:'browser',format:'iife'});
const browser=await launch({executablePath,headless:'shell',pipe:true});
try{
  for(const [title,width,count,mimeType,language] of [
    ['单幅邀请函',640,1,'image/webp','zh'],['风景组照',800,2,'image/jpeg','zh'],['Animated title',360,3,'image/png','en']
  ]){
    const page=await browser.newPage();
    await page.setOfflineMode(true);
    page.setDefaultTimeout(5000);
    await page.setViewport({width,height:720});
    await page.setContent('<div id="aiSheet" class="studioDialog" style="height:100vh"><div class="chatPage"><section class="dialogBody"><div class="aiForm" inert></div></section><footer><textarea></textarea><button id="aiRequest"></button></footer></div></div>');
    await page.addStyleTag({path:path.join(source,'editor.css')});
    await page.addScriptTag({content:bundle.outputFiles[0].text});
    const images=await page.evaluate(({count,mimeType})=>Array.from({length:count},(_,i)=>{
      const canvas=document.createElement('canvas'),ctx=canvas.getContext('2d');
      canvas.width=count===2?640:360;canvas.height=count===2?360:640;
      ctx.fillStyle=['#114860','#64375e','#244654'][i];ctx.fillRect(0,0,canvas.width,canvas.height);
      ctx.fillStyle='#ffdcab';ctx.beginPath();ctx.arc(110+50*i,140,70,0,Math.PI*2);ctx.fill();
      return {type:'image',mimeType,data:canvas.toDataURL(mimeType).split(',')[1]};
    }),{count,mimeType});
    const prompts=interactions(new AbortController().signal);
    const q={kind:'confirm',design:true,title,detail:title,images};
    const revoked=new AbortController();
    const answers=[prompts.confirm({...q,images:[images[0],{...images[1],data:'iVBORw0KGgo='}]}),
      prompts.confirm(q),prompts.confirm(q,revoked.signal).catch(error=>error.name),
      prompts.confirm({...q,images:[...images].reverse()}),
      prompts.confirm({kind:'text',title:'Choose a format',choices:['Wide','Square']}),
      prompts.confirm({kind:'text',title:'Caption',detail:'What should appear?'})];
    await page.exposeFunction('fixture',request=>{
      assert.equal(request.viewer,'owner');
      if(request.command==='answer')assert(prompts.answer(request.request,request.value));
      const current=prompts.question();
      return {events:[],cursor:0,question:current&&current.id===request.seenQuestion?{id:current.id}:current,
        terminal:!current?{result:{answer:'Done'}}:undefined};
    });
    await page.evaluate(async({title,language})=>{
      window.__vidbricksLanguage=language;
      const turns=[],store={id:'project-chat',collapsed:true};
      window.fetch=async(url,opts)=>{
        const body=JSON.parse(opts.body);
        const data=url==='/ai-job'?await window.fixture(body):url==='/chats'?{groups:[]}:
          body.action==='history'?{turns}:{job:'job'};
        return Response.json(data);
      };
      const api=testUI.aiService(()=>({dirty:false}),'owner');
      const controller=new AbortController(),left=document.querySelector('.aiForm');
      const chat=testUI.aiConversation({api,id:'clip',store,model:document.createElement('select'),
        prompt:document.querySelector('textarea'),footer:document.querySelector('footer'),
        lifetime:controller.signal,warn:e=>{throw e;},clearDraft(){},drafts:()=>[],onFinish(){}});
      left.after(chat.history,chat.current,chat.trace,chat.designs);
      await chat.loaded;
      window.reportProgress=chat.report;
      chat.begin('Loading',{text:title});
      void api({session:store.id,action:'plan'},controller.signal,chat.report,undefined,chat.questions).then(result=>{
        turns.push({session:store.id,composition:'clip',prompt:title,at:Date.now(),native:true,...result});
        left.inert=false;
        chat.end(true,true);
      });
    },{title,language});
    const approve='#aiSheet .designApprove';
    await page.waitForSelector(approve+':disabled');
    await page.waitForFunction(()=>[...document.querySelectorAll('.designReview img')].every(img=>img.complete));
    assert(await page.$eval(approve,n=>n.disabled));
    assert.equal(await page.$('#agentQuestion'),null);
    await page.click('.designDecline');
    await page.waitForSelector(approve+':enabled');
    assert.equal(await page.$$eval('.designReview:last-child img',nodes=>nodes.filter(n=>n.naturalWidth&&n.clientHeight).length),count);
    assert(await page.$eval('.designReview:last-child',n=>n.scrollWidth<=n.clientWidth&&!n.closest('[inert]')));
    await page.click('.designReview:last-child .designGallery button');
    await page.waitForSelector('.designGallery .expanded');
    await page.type('.designFeedback','More contrast');
    assert(await page.$eval(approve,n=>n.disabled));
    await page.click('.designDecline');
    await page.waitForSelector(approve+':enabled');
    const stale=await page.$(approve);
    assert(await page.evaluate(()=>{
      const reply=document.querySelector('.designReview:has(.designReply>div)');
      const trace=reply.nextElementSibling;
      return trace.matches('details.aiTrace[open]')&&trace.nextElementSibling.matches('.designReview');
    }));
    revoked.abort();
    await page.waitForFunction(()=>document.querySelectorAll('.designReview').length===4);
    assert(await stale.evaluate(button=>button.disabled&&!button.isConnected));
    await page.waitForSelector(approve+':enabled');
    assert.equal((await page.$$(approve)).length,1);
    await page.click(approve);
    await page.waitForSelector('.agentExchange select');
    assert.match(await page.$eval('.aiDesigns>.aiTrace[open]>summary',n=>n.textContent),/等待你的回复|Waiting for your reply/);
    await page.select('.agentExchange select','Square');
    await page.click('.agentReplyActions .primary');
    await page.waitForSelector('.agentExchange textarea');
    await page.type('.agentExchange textarea','Opening credits');
    await page.keyboard.press('Enter');
    await page.waitForSelector('.agentExchange + .aiTrace[open]:last-child');
    await page.evaluate(()=>{
      const trace=document.querySelector('.aiDesigns>.aiTrace:last-child');
      window.reportProgress({phase:'receiving',preview:'Public preview'});
      if(trace.querySelector('.agentStreaming').textContent!=='Public preview')throw Error('Missing preview');
      window.reportProgress({phase:'commentary',text:'Checking layout'});
      if(trace.textContent.includes('Public preview'))throw Error('Duplicate preview');
      window.reportProgress({phase:'reasoning',text:'PRIVATE'});
      for(const call of [1,2])window.reportProgress({phase:'tool',tool:'read',source:'native',call});
      for(const call of [2,1])window.reportProgress({phase:'nativeToolEnd',tool:'read',source:'native',call,status:call===2?'error':'returned',elapsedMs:call*5});
    });
    assert(await page.$eval('.aiDesigns>.aiTrace:last-child',trace=>
      trace.querySelector('.aiComment')?.textContent==='Checking layout'&&trace.querySelectorAll('.agentTool').length===2&&
      !trace.textContent.includes('PRIVATE')&&!!trace.querySelector('.agentTools[open] .agentError')));
    await page.waitForSelector('.aiLog .designReview img');
    assert(await page.$eval('.aiLog .agentExchange:last-of-type',node=>
      node.nextElementSibling.querySelector('.aiComment')?.textContent==='Checking layout'));
    assert.deepEqual(await Promise.all(answers),[false,{approved:false,feedback:'More contrast'},'AbortError',true,'Square','Opening credits']);
    assert.match(await page.$eval('.aiLog',n=>n.textContent),/More contrast/);
    assert.equal((await page.$$('.aiLog .designReview')).length,4);
    assert.equal(await page.$('.designActions'),null);
    assert.equal(await page.$('#agentQuestion'),null);
    await page.evaluate(()=>{window.reply=testUI.interaction({kind:'confirm',title:'Regular permission'});});
    await page.click('#agentQuestion .primary');
    assert.equal(await page.evaluate(()=>window.reply),true);
    await page.evaluate(async()=>{
      const bytes=new Uint8Array(1644),v=new DataView(bytes.buffer);
      for(const [at,text] of [[0,'RIFF'],[8,'WAVEfmt '],[36,'data']])bytes.set(new TextEncoder().encode(text),at);
      for(const [at,n] of [[4,1636],[16,16],[24,8000],[28,16000],[40,1600]])v.setUint32(at,n,true);
      for(const [at,n] of [[20,1],[22,1],[32,2],[34,16]])v.setUint16(at,n,true);
      const {node,answer}=testUI.designMessage({images:[{type:'audio',mimeType:'audio/wav',data:btoa(String.fromCharCode(...bytes))}]},new AbortController().signal);
      document.body.append(node);window.audioDecision=answer;
    });
    await page.waitForSelector('.designApprove:enabled');
    assert(await page.$eval('.designGallery audio',a=>a.duration>0&&a.controls));
    await page.click('.designApprove:enabled');
    assert.equal(await page.evaluate(()=>window.audioDecision),true);
    await page.close();
  }
  console.log('Inline design reviews verified in Chromium Headless Shell');
}finally{
  await browser.close();
}
