// Exercise the real job poller, conversation and browser decoder. No model,
// network, live editor, user profile or project media are involved.
import assert from 'node:assert/strict';
import {checkImeKeys} from './ime-keys.mjs';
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
  export {exchange,prose} from './agent-timeline.mjs';
  export {interaction,designMessage} from './agent-controls.mjs';
`},bundle:true,write:false,globalName:'testUI',platform:'browser',format:'iife'});
const browser=await launch({executablePath,headless:'shell',pipe:true});
try{
  for(const [title,width,count,mimeType,language] of [
    ['单幅邀请函',640,1,'image/webp','zh'],['风景组照',800,2,'image/jpeg','zh'],['Animated title',360,3,'image/png','en']
  ]){
    const page=await browser.newPage();
    await page.setOfflineMode(true);
    // Data-URI images and nested design controls can settle more slowly on
    // macOS ARM64 runners. Keep every wait bounded while allowing that local
    // browser work to finish before reporting a test failure.
    page.setDefaultTimeout(15000);
    await page.setViewport({width,height:720});
    await page.setContent('<div id="aiSheet" class="studioDialog" style="height:100vh;display:flex;flex-direction:column"><div class="chatPage"><section class="dialogBody"><div class="aiForm" inert></div></section><footer><textarea></textarea><button id="aiRequest"></button></footer></div></div>');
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
    const choices=['阶梯式收束，分成五层。每一层的格子大小相同，越往里格子越少。','保持外框不变，逐层缩小格子间距，让远处的棋盘看起来更密。'];
    const answers=[prompts.confirm({...q,images:[images[0],{...images[1],data:'iVBORw0KGgo='}]}),
      prompts.confirm(q),prompts.confirm(q,revoked.signal).catch(error=>error.name),
      prompts.confirm({...q,images:[...images].reverse()}),
      prompts.confirm({kind:'text',title:'你希望棋盘怎样表现远近关系？',detail:'第一种方案更容易看清层数，第二种能保留完整的棋盘轮廓。',choices}),
      prompts.confirm({kind:'text',title:'希望保留哪些现场声音？',detail:'可以同时保留多条声音，也可以补充其他要求。',
        choices:['海浪','脚步'],descriptions:['保留背景里的海浪声','突出人物靠近镜头时的脚步声'],multiple:true,allowOther:true}),
      prompts.confirm({kind:'text',title:'画幅',choices:['横版','竖版'],descriptions:['16:9','9:16'],allowOther:true}),
      prompts.confirm({kind:'text',title:'商品展示',fields:[
        {key:'count',title:'镜头数',type:'integer',min:1,required:true},
        {key:'style',title:'灯光',type:'string',choices:['day','night'],labels:['明亮','夜景'],initial:'night'}]}),
      prompts.confirm({kind:'text',title:'Choose a format',choices:['Wide','Square']}),
      prompts.confirm({kind:'text',title:'Caption',detail:'What should appear?'})];
    // Emit the final progress before the simulated client finishes. Replies
    // no longer leave an implicit polling delay for these events.
    const finished=Promise.withResolvers();
    await page.exposeFunction('fixture',async request=>{
      assert.equal(request.viewer,'owner');
      if(request.command==='answer')assert(prompts.answer(request.request,request.value));
      const current=prompts.question();
      if(!current)await finished.promise;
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
        chat.end(true);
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
    await checkImeKeys(page,'.designFeedback');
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
    const question='#aiSheet .aiDesigns .agentExchange:has(.questionChoices)';
    await page.waitForSelector(question);
    assert.equal(await page.$('#agentQuestion'),null);
    await page.click(question+' .questionChoices label:last-child');
    assert.ok(await page.$eval(question,n=>n.scrollWidth<=n.clientWidth&&!n.closest('[inert]')));
    await page.click(question+' .agentReplyActions .primary');
    await page.waitForSelector(question+' input[type=checkbox]');
    assert.ok(await page.$eval(question+' .primary',n=>n.disabled));
    await page.click(question+' label:first-of-type');
    await page.click(question+' label:nth-of-type(2)');
    assert.ok(await page.$eval(question,n=>n.scrollWidth<=n.clientWidth&&n.innerText.includes('海浪声')));
    if(process.env.VB_SCREENSHOTS&&width===640)await page.screenshot({path:path.join(process.env.VB_SCREENSHOTS,'agent-multi.png')});
    await page.click(question+' .primary');
    await page.waitForSelector(question+' input[type=radio]');
    await page.click(question+' label:last-of-type');
    await page.type(question+' textarea','方形');
    await page.click(question+' .primary');
    await page.waitForSelector('.questionForm');
    assert.equal(await page.$('#agentQuestion'),null);
    assert.ok(await page.$eval('.agentReplyActions .primary',n=>n.disabled));
    await page.type('.questionForm input','3');
    await page.click('.agentReplyActions .primary');
    await page.waitForSelector(question+' input[value=Square]');
    assert.match(await page.$eval('.aiDesigns>.aiTrace[open]>summary',n=>n.textContent),/等待你的回复|Waiting for your reply/);
    await page.click(question+' input[value=Square]');
    await page.click('.agentReplyActions .primary');
    await page.waitForSelector('.agentExchange textarea');
    await page.type('.agentExchange textarea','Opening credits');
    await checkImeKeys(page,'.agentExchange textarea');
    await page.keyboard.press('Enter');
    await page.waitForSelector('.agentExchange + .aiTrace[open]:last-child');
    await page.evaluate(()=>{
      const trace=document.querySelector('.aiDesigns>.aiTrace:last-child');
      window.reportProgress({phase:'receiving',preview:'Public preview'});
      if(trace.querySelector('.agentStreaming').textContent!=='Public preview')throw Error('Missing preview');
      window.reportProgress({phase:'commentary',text:'Checking layout'});
      if(trace.textContent.includes('Public preview'))throw Error('Duplicate preview');
      window.reportProgress({phase:'brief'});
      if(!/已收到创作要求|Brief received/.test(trace.textContent))throw Error('Legacy progress could not be read');
      window.reportProgress({phase:'brief',settings:{width:1080,height:1920,seconds:10,fps:30}});
      if(!trace.textContent.includes('1080 × 1920'))throw Error('Missing canvas dimensions');
      window.reportProgress({phase:'reasoning',text:'PRIVATE'});
      for(const call of [1,2])window.reportProgress({phase:'tool',tool:'read',source:'native',call});
      for(const call of [2,1])window.reportProgress({phase:'nativeToolEnd',tool:'read',source:'native',call,status:call===2?'error':'returned',elapsedMs:call*5});
    });
    assert(await page.$eval('.aiDesigns>.aiTrace:last-child',trace=>
      trace.querySelector('.aiComment')?.textContent==='Checking layout'&&trace.querySelectorAll('.agentTool').length===2&&
      !trace.textContent.includes('PRIVATE')&&!!trace.querySelector('.agentTools[open] .agentError')));
    finished.resolve();
    await page.waitForSelector('.aiLog .designReview img');
    assert(await page.$eval('.aiLog .agentExchange:last-of-type',node=>
      node.nextElementSibling.querySelector('.aiComment')?.textContent==='Checking layout'));
    assert.deepEqual(await Promise.all(answers),[false,{approved:false,feedback:'More contrast'},'AbortError',true,choices[1],
      ['海浪','脚步'],'方形','{"count":3,"style":"night"}','Square','Opening credits']);
    assert.match(await page.$eval('.aiLog',n=>n.textContent),/More contrast/);
    assert.equal((await page.$$('.aiLog .designReview')).length,4);
    assert.equal(await page.$('.designActions'),null);
    assert.equal(await page.$('#agentQuestion'),null);
    // A missed click must fail at the page timeout. Returning a pending answer
    // from evaluate would leave the CDP call waiting for the protocol timeout.
    const click=selector=>page.locator(selector).click();
    const submit=async selector=>{
      try{
        await click(selector);
        await page.waitForFunction(()=>window.decision.settled);
        return await page.evaluate(()=>window.decision.answer);
      }catch(error){
        throw new Error(`提交失败 (${width}px, ${language}) ${selector}`,{cause:error});
      }
    };
    await page.evaluate(()=>{
      window.trackAnswer=answer=>{
        const decision=window.decision={answer,settled:false};
        const settle=()=>{decision.settled=true;};
        answer.then(settle,settle);
      };
      window.ask=q=>{
        const {node,answer}=testUI.exchange(q,new AbortController().signal);
        document.querySelector('.aiDesigns').append(node);
        window.trackAnswer(answer);
      };
      window.ask({kind:'confirm',title:'素材库 · 查询图片',decisions:[
        {kind:'allow_always',id:'remember',label:'允许查询这个素材目录'},{kind:'reject_once',id:'reject',label:'拒绝这次查询'}]});
    });
    assert.doesNotMatch(await page.$eval('.agentConfirm',n=>n.innerText),/允许本次|Allow once/);
    if(process.env.VB_SCREENSHOTS&&width===640)await page.screenshot({path:path.join(process.env.VB_SCREENSHOTS,'agent-permission.png')});
    assert.equal(await submit('.agentConfirm .permissionDecisions button'),'remember');
    await page.evaluate(()=>{window.ask({kind:'confirm',title:'Regular permission'});});
    assert.equal(await submit('.agentConfirm .primary'),true);
    assert.equal(await page.$('#agentQuestion'),null);
    await page.evaluate(()=>window.ask({kind:'text',pages:[
      {title:'采访',choices:['主持人','嘉宾']},
      {title:'收音',choices:['人声','音乐','环境'],multiple:true,allowOther:true}
    ]}));
    await click(question+' input[value=主持人]');
    await click(question+' .primary');
    await click(question+' input[value=人声]');
    await click(question+' input[value=环境]');
    await click(question+' .primary');
    await click('.questionReview button:first-child');
    await click(question+' input[value=嘉宾]');
    await click(question+' .primary');
    assert.equal(await page.$$(question+' :checked').then(rows=>rows.length),2);
    await click(question+' .primary');
    assert.deepEqual(await submit('.agentExchange:has(.questionReview) .agentReplyActions .primary'),['嘉宾',['人声','环境']]);
    assert(await page.evaluate(()=>{
      const n=testUI.prose(document.createElement('div'),'**标题** <script> `ok`');
      return n.querySelector('strong').textContent==='标题'&&!n.querySelector('script')&&!!n.querySelector('code');
    }));
    await page.evaluate(async()=>{
      const bytes=new Uint8Array(1644),v=new DataView(bytes.buffer);
      for(const [at,text] of [[0,'RIFF'],[8,'WAVEfmt '],[36,'data']])bytes.set(new TextEncoder().encode(text),at);
      for(const [at,n] of [[4,1636],[16,16],[24,8000],[28,16000],[40,1600]])v.setUint32(at,n,true);
      for(const [at,n] of [[20,1],[22,1],[32,2],[34,16]])v.setUint16(at,n,true);
      const {node,answer}=testUI.designMessage({images:[{type:'audio',mimeType:'audio/wav',data:btoa(String.fromCharCode(...bytes))}]},new AbortController().signal);
      document.querySelector('.aiDesigns').append(node);
      window.trackAnswer(answer);
    });
    await page.waitForSelector('.designApprove:enabled');
    assert(await page.$eval('.designGallery audio',a=>a.duration>0&&a.controls));
    assert.equal(await submit('.aiDesigns .designApprove:enabled'),true);
    // A utility job with its own disabled form must keep the reply interactive.
    await page.evaluate(()=>{
      const host=document.createElement('dialog');
      host.innerHTML='<section inert></section><footer></footer>';
      document.body.append(host);host.showModal();
      const api=testUI.aiService(()=>({dirty:false}),'utility');
      api.questionHost=host;
      window.fetch=async(url,options)=>{
        const {command,value}=JSON.parse(options.body);
        if(command==='answer')window.selected=value;
        return Response.json(url==='/ai'?{job:'utility'}:window.selected?
          {terminal:{result:window.selected},events:[]}:
          {question:{kind:'text',id:'format',title:'Format',choices:['MP4','WebM']},events:[]});
      };
      window.trackAnswer(api({action:'variants'},new AbortController().signal));
    });
    await page.waitForSelector('.taskExchange input[value=WebM]');
    assert.equal(await page.$('#agentQuestion'),null);
    await click('.taskExchange input[value=WebM]');
    assert.equal(await submit('.taskExchange .primary'),'WebM');
    await page.close();
  }
  console.log('Inline design reviews verified in Chromium Headless Shell');
}finally{
  await browser.close();
}
