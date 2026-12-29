// Exercise actual protocol steering, approval-safe reconnect, queue and chat isolation.
import {copyStarter} from '../../test/starter-fixture.mjs';
import assert from 'node:assert/strict';
import {checkImeKeys} from './ime-keys.mjs';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {installAuthor} from './offline-author.mjs';

const out=fs.mkdtempSync(path.join(os.tmpdir(),'vb-sessions-'));
delete process.env.VIDBRICKS_AGENT;
delete process.env.VIDBRICKS_PI;
Object.assign(process.env,{VIDBRICKS_HOME:out,TMPDIR:out,TMP:out,TEMP:out});
const {withPage}=await import('../../scripts/render/browser.mjs');
const {hotfixStore}=await import('../hotfix.mjs');
const {startEditor}=await import('../editor.mjs');
const {history:readHistory}=await import('../assistant.mjs');
const directory=path.join(out,'project'),executable=path.join(out,'peer.mjs'),log=path.join(out,'requests.jsonl');
copyStarter(directory);
installAuthor(executable,async({prompt,call,sessionId,flag,receive,send})=>{
  const name=prompt.split('\n')[0];
  fs.appendFileSync(new URL('./requests.jsonl',import.meta.url),JSON.stringify({sessionId,name,
    model:flag('--model'),thinking:flag('--thinking')})+'\n');
  if(name.includes('失败测试'))throw Error('离线故障测试');
  if(name.includes('等待取消')){
    send({type:'tool_execution_start',toolName:'pending-user-cancel'});
    const stop=await receive();
    assert.equal(stop.type,'abort');
    return '已收到停止';
  }
  if(name.includes('夏日主题')){
    send({type:'message_end',message:{role:'assistant',stopReason:'toolUse',content:[{type:'text',text:'正在检查夏日素材'}]}});
    const input=await receive();
    assert.equal(input.type,'steer');
    assert.equal(input.message,'   保留标题\n\t保持原来的时间  ');
    send({type:'response',id:input.id,success:true,data:{}});
    send({type:'tool_execution_start',toolName:'first-steer-received'});
    const second=await receive();
    assert.equal(second.type,'steer');
    assert.equal(second.message,'\n沿用蓝色\n\n');
    assert.notEqual(second.id,input.id);
    send({type:'response',id:second.id,success:true,data:{}});
    const scene={width:640,height:360,fps:30,seconds:59,objects:[
      {id:'back',kind:'rectangle',size:['w','h'],props:{tint:'#436799'}},
      {id:'heading',kind:'text',text:'测试标题',motion:{y:'100*t'}}]};
    const result=await call('video_write',{path:'scene.json',content:JSON.stringify(scene)});
    assert(!result.isError,result.content[0]?.text);
    return '夏日动画已完成';
  }
  return '来自原生对话的回复';
});
const editor=await startEditor({directory,executable,hotfixes:hotfixStore({home:out})});
try{
  await withPage({script:'window.seekFrame=()=>{}',job:{scene:{width:1470,height:810}}},async({page})=>{
    page.setDefaultTimeout(60000);
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    page.on('dialog',d=>d.accept());
    const fill=(sel,v)=>page.$eval(sel,(el,v)=>{el.value=v;el.dispatchEvent(new Event('input'));},v);
    const value=sel=>page.$eval(sel,n=>n.value);
    const send=async text=>{await fill('#aiPrompt',text);await page.click('#aiRequest');};
    const wait=()=>page.waitForFunction(()=>!document.querySelector('#aiMode').disabled);
    const seen=()=>fs.readFileSync(log,'utf8').trim().split('\n').map(JSON.parse);
    const history=label=>page.waitForFunction(label=>document.querySelector('#aiSheet')?.textContent.includes(label),{},label);
    try{
      await page.goto(editor.url);await page.waitForFunction(()=>window.vidbricks);
      await page.click('#assistant');
      await page.waitForSelector('#agentPicker option[value="pi"]');
      assert(!fs.existsSync(log));
      await page.select('#agentPicker','pi');
      await page.evaluate(()=>{
        const panel=document.querySelector('#agentPicker').closest('details');
        [...panel.querySelectorAll('button')].find(b=>b.textContent.includes('检查连接')).click();
      });
      await page.waitForSelector('#aiModel option[value="mock/author"]');
      await page.select('#aiModel','mock/author');await page.select('#aiThinking','high');
      assert(!fs.existsSync(log),'Inspecting a client must not submit a prompt');
      await send('做一个夏日主题动画');
      await history('正在检查夏日素材');
      assert.equal(await page.$('.aiSettingsConflict'),null);
      const first=await value('#aiSession');
      assert.equal(seen().length,1);
      assert.equal(seen()[0].model,'mock/author');assert.equal(seen()[0].thinking,'high');
      await page.reload();
      await page.waitForFunction(()=>window.vidbricks&&document.querySelector('#aiMode')?.disabled);
      await history('正在检查夏日素材');
      assert.equal(await value('#aiSession'),first);
      assert.equal(seen().length,1,'Reconnecting must not resend a prompt');
      const updates=['   保留标题\n\t保持原来的时间  ','\n沿用蓝色\n\n'];
      await fill('#aiPrompt',updates[0]);
      await page.waitForSelector('#aiSend:enabled',{visible:true});await page.click('#aiSend');
      await history('first-steer-received');
      await fill('#aiPrompt',updates[1]);
      await page.waitForSelector('#aiSend:enabled',{visible:true});await page.click('#aiSend');
      await wait();
      await page.waitForSelector('#aiAccept',{visible:true});
      assert.equal(await value('#aiPrompt'),'');
      assert.equal(await page.$eval('#currentFrame',n=>n.max),'1769');
      assert.equal(seen().length,1,'Steering uses the running native client');
      const turn=readHistory(directory).at(-1);
      assert.deepEqual(turn.updates,updates);
      assert.equal(turn.prompt,['做一个夏日主题动画',...updates].join('\n'));
      const item='.aiLog article:first-of-type';
      await page.waitForSelector(item+' > button',{visible:true});
      await page.click(item+' > button');
      assert.equal(await value('#aiPrompt'),'做一个夏日主题动画');
      assert.deepEqual(await page.$$eval(item+' .chatUpdate',nodes=>nodes.map(n=>n.textContent)),updates);
      for(const [index,text] of updates.entries()){
        await fill('#aiPrompt','');
        await page.$$eval(item+' .chatUpdate',(nodes,i)=>nodes[i].click(),index);
        assert.equal(await value('#aiPrompt'),text);
      }
      await fill('#aiPrompt','');
      await page.click(item+' .chatReuseAll');
      assert.equal(await value('#aiPrompt'),turn.prompt);
      assert.equal(seen().length,1);
      await fill('#aiPrompt','');
      if(process.env.VB_SCREENSHOTS)await page.screenshot({path:path.join(process.env.VB_SCREENSHOTS,'chat-updates.png')});
      await page.waitForFunction(()=>!document.querySelector('#aiManage').disabled);
      await page.click('#aiManage');await page.click('#aiRename');
      await fill('#aiChatTitle','夏日主题广告');
      await checkImeKeys(page,'#aiChatTitle',['Enter','Escape']);
      await page.keyboard.press('Enter');
      await page.waitForFunction(()=>document.querySelector('#aiSession').title==='夏日主题广告');
      await send('失败测试');await wait();await history('离线故障测试');
      assert.equal(seen().length,2,'Errors must not trigger automatic model retries');
      assert.equal(seen()[1].sessionId,seen()[0].sessionId);
      await page.click('#aiNewChat');
      await page.waitForFunction(()=>!document.querySelector('#agentPicker').disabled);
      assert.notEqual(first,await value('#aiSession'));
      await send('能否给另一条视频一个建议？');await wait();await history('来自原生对话的回复');
      assert.notEqual(seen()[2].sessionId,seen()[0].sessionId);
      await send('等待取消');
      await history('pending-user-cancel');
      await fill('#aiPrompt','排队消息');await page.click('#aiQueueSend');
      await page.waitForSelector('.queueRow');
      await fill('#aiPrompt','保留片尾原声');await page.click('#aiQueueSend');
      await page.click('#aiRequest');await wait();
      await page.waitForSelector('.aiQueue>button',{visible:true});
      const queued=()=>page.$$eval('.queueRow span',nodes=>nodes.map(n=>n.textContent));
      const remove='.queueRow button[aria-label="从队列移除"]';
      assert.deepEqual(await queued(),['排队消息','保留片尾原声']);
      await page.click(remove);
      assert.deepEqual(await queued(),['保留片尾原声']);
      await page.click(remove);
      assert.equal(await page.$('.queueRow'),null);
      assert.equal(await value('#aiPrompt'),'等待取消');
      assert.equal(seen().length,4);
      assert.equal(seen()[2].sessionId,seen()[3].sessionId);
      await page.waitForFunction(id=>[...document.querySelectorAll('.chatRow')].some(o=>o.dataset.session===id),{},first);
      await page.click('.chatRow[data-session="'+first+'"]');
      await history('夏日主题');
      assert.equal(await page.$eval('#aiSession',n=>n.title),'夏日主题广告');
      assert.deepEqual(errors,[]);
      console.log('PASS · reload, two native steering messages and resume, rename, failure, new chat, stop and queue');
    }catch(error){
      console.error(errors,await page.evaluate(()=>document.querySelector('#aiSheet')?.innerText.slice(-960)));
      if(fs.existsSync(log))console.error(seen());
      if(fs.existsSync(executable+'.log'))console.error(fs.readFileSync(executable+'.log','utf8'));
      throw error;
    }
  });
}finally{await editor.close();fs.rmSync(out,{recursive:true,force:true,maxRetries:3});}
