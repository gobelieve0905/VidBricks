// End-to-end desktop editor test with a local Pi RPC fixture. No provider requests.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {startEditor} from '../editor.mjs';
import {hotfixStore} from '../hotfix.mjs';
import {withPage} from '../../scripts/render/browser.mjs';

const out=fs.mkdtempSync(path.join(os.tmpdir(),'vb-sessions-'));
console.log(out);
const directory=path.join(out,'fixture'),executable=path.join(out,'pi.mjs');
fs.cpSync(path.resolve(import.meta.dirname,'../../starter'),directory,{recursive:true});
fs.writeFileSync(executable,`
import {createInterface} from 'node:readline';
import fs from 'node:fs';
if(process.argv.includes('--version')){console.log('1.10.0');process.exit();}
const model={provider:'local',id:'fixture',name:'Preview',reasoning:true};
const thinkingLevel=process.argv.includes('--thinking')?process.argv[process.argv.indexOf('--thinking')+1]:'low';
const send=m=>console.log(JSON.stringify(m));
let body,interrupted=false;
for await(const line of createInterface({input:process.stdin})){
 const {id,type,message}=JSON.parse(line);
 if(type==='abort'){interrupted=true;send({type:'agent_settled',aborted:true});}
 send({type:'response',id,success:true,data:{model,models:[model],thinkingLevel,disposition:'started'}});
 if(type!=='prompt')continue;
 if(message.includes('"instruction":')){
   const input=JSON.parse(message.split('\\n').find(s=>s.startsWith('{"')&&s.includes('"instruction":')));
   const target=input.objects.find(o=>o.content?.text==='测试镜头1');
   const text=JSON.stringify({operations:[{op:'text',id:target.id,value:input.instruction}]});
   send({type:'message_end',message:{role:'assistant',stopReason:'stop',content:[{type:'text',text}]}});
   send({type:'agent_settled'});continue;
 }
 if(message.startsWith('用户刚刚调整')){
   if(!body||!interrupted)throw Error('lost original session');
   body.brief+='\\n'+message.split('\\n').at(-1);
   interrupted=false;
 }else body=JSON.parse(message.split('\\n').find(s=>s.startsWith('{"')&&s.includes('"brief":')));
 fs.appendFileSync('queries.jsonl',JSON.stringify(body)+'\\n');
 send({type:'message_update',assistantMessageEvent:{type:'text_delta',delta:'{"shots":['}});
 if(body.brief==='制作一条夏日主题竖屏广告'||body.brief.endsWith('浅蓝色'))continue;
 const shots=Array.from({length:body.settings.count},(_,i)=>({title:'测试镜头'+(i+1),seconds:5,background:'#111111',ink:'#ffffff',accent:'#228833',sound:'none'}));
 const studio=process.argv.some(a=>a.endsWith('studio-generation-tools.mjs'));
 if(studio)fs.writeFileSync('scene.json',JSON.stringify({name:'夏日广告',objects:[{id:'heading',kind:'text',text:'夏日',motion:{y:'100*t'}}]}));
 if(studio)send({type:'tool_execution_end',toolName:'video_write',isError:false});
 const text=studio?'已完成':body.brief==='失败'?'{"shots":[':'方案如下：'+JSON.stringify({shots})+'。';
 send({type:'message_end',message:{role:'assistant',stopReason:'stop',content:[{type:'text',text}]}});
 send({type:'agent_settled'});
}
`);
const editor=await startEditor({directory,executable,hotfixes:hotfixStore({home:out})});
try{
  await withPage({script:'window.seekFrame=()=>{}',job:{scene:{width:1470,height:810}}},async({page})=>{
    page.setDefaultTimeout(15000);
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    page.on('dialog',d=>d.accept());
    const open=async()=>{
      await page.goto(editor.url);
      await page.waitForFunction(()=>window.vidbricks);
      await page.click('#assistant');
      await page.waitForSelector('#aiModel option[value="local/fixture"]');
      await page.select('#aiMode','generate');
      assert.equal(await page.$eval('.aiAdvanced',n=>n.open),false);
      assert.equal(await page.$eval('[data-field=flow]',n=>n.value),'direct');

    };
    const fill=(sel,v)=>page.$eval(sel,(el,v)=>{el.value=v;el.dispatchEvent(new Event('input'));},v);
    const send=async text=>{await fill('#aiPrompt',text);await page.click('#aiRequest');};
    const value=sel=>page.$eval(sel,n=>n.value);
    const wait=()=>page.waitForFunction(()=>!document.querySelector('#aiMode').disabled);
    const shot=name=>page.screenshot({path:path.join(out,name+'.png')});
    try{
      await open();
      await page.select('[data-field=flow]','review');
      await page.select('#aiModel','local/fixture');await page.select('#aiThinking','high');
      await fill('[data-field=width]',1080);await fill('[data-field=height]',1920);
      await fill('[data-field=seconds]',60);
      assert.equal(await value('[data-field=count]'),'12');
      await send('制作一条夏日主题竖屏广告');
      await page.waitForFunction(()=>document.querySelector('.aiActivity').innerText.includes('10 字符'));
      await shot('activity');
      await fill('.aiActivity input','改成浅蓝色');
      await page.click('#aiSend');
      await page.waitForFunction(()=>document.querySelector('.aiSent').textContent.includes('已发送'));
      await shot('sent');
      await page.focus('.aiActivity input');
      await fill('.aiActivity input','保留标题');await page.keyboard.press('Enter');
      await page.waitForSelector('#shotProgress');await wait();
      assert.equal(await page.$$eval('.shotCard',ns=>ns.length),12);
      const first=await value('#aiSession');
      await page.waitForFunction(()=>!document.querySelector('#aiManage').disabled);
      await page.click('#aiManage');await page.click('#aiRename');
      await fill('#aiChatTitle','夏日主题广告');await shot('rename');await page.keyboard.press('Enter');
      await page.waitForFunction(()=>document.querySelector('#aiSession').title==='夏日主题广告');
      await send('失败');await wait();
      await page.waitForFunction(()=>document.querySelector('.aiLog summary').textContent.includes('失败'));
      assert.equal(await page.$('#shotProgress'),null);
      assert.match(await page.$eval('#aiSheet footer output',n=>n.textContent),/不完整/);
      await shot('error');
      await page.click('#aiNewChat');
      const second=await value('#aiSession');assert.notEqual(first,second);
      await send('另一个项目');await wait();
      await page.waitForFunction(()=>document.querySelector('#aiSession option').textContent.includes('另一个'));
      await open();
      await page.waitForFunction(id=>[...document.querySelector('#aiSession').options].some(o=>o.value===id),{},first);
      await page.select('[data-field=flow]','review');
      await page.select('#aiSession',first);
      await page.waitForSelector('#shotProgress');
      assert.equal(await page.$eval('#aiSession',n=>n.title),'夏日主题广告');
      await page.waitForFunction(()=>document.querySelector('.aiLog').textContent.includes('高'));
      await shot('history');
      await send('保留上次的背景');await wait();
      const requests=fs.readFileSync(path.join(directory,'queries.jsonl'),'utf8').trim().split('\n').map(JSON.parse);
      assert.equal(requests[2].brief,'制作一条夏日主题竖屏广告\n改成浅蓝色\n保留标题');
      assert.equal(requests.filter(r=>r.brief==='失败').length,2);
      assert.equal(requests.find(r=>r.brief==='另一个项目').previousShots,undefined);
      assert.equal(requests.at(-1).previousShots.length,12);
      assert(requests.at(-1).conversation.some(r=>r.prompt.includes('浅蓝色')));
      assert(!requests.at(-1).conversation.some(r=>r.prompt==='另一个项目'));
      await page.select('[data-field=flow]','direct');
      await page.click('#continueCreation');
      await page.waitForFunction(()=>document.querySelector('.aiActivity').innerText.includes('正在渲染预览'));
      await fill('.aiActivity input','夏日特惠');await page.click('#aiSend');
      await page.waitForSelector('#aiAccept',{visible:true,timeout:40000});
      await page.waitForFunction(()=>document.querySelector('.aiLog').innerText.includes('夏日特惠'));
      assert.equal(await page.$eval('#aiSheet footer output',n=>n.textContent),'');
      const log=JSON.parse(fs.readFileSync(path.join(directory,'.vidbricks/conversation/history.json')));
      assert.equal(log.at(-1).action,'refine');assert(!log.at(-1).status);
      assert.equal(log.at(-1).sessionTitle,'夏日主题广告');
      await open();
      await page.waitForFunction(()=>document.querySelector('#aiSession').title==='夏日主题广告');
      const checkpoints=()=>fs.readdirSync(path.join(directory,'.vidbricks','creation'));
      const snapshots=()=>fs.readdirSync(path.join(directory,'.vidbricks','snapshots'));
      const saved=snapshots();
      assert.equal(checkpoints().length,2);
      await page.click('#aiManage');await page.click('#aiDelete');await shot('delete');
      await page.keyboard.press('Escape');assert.equal(checkpoints().length,2);
      await page.click('#aiManage');await page.click('#aiDelete');await page.click('#aiConfirmDelete');
      await page.waitForFunction(id=>document.querySelector('#aiSession').value===id,{},second);
      assert.equal(checkpoints().length,1);assert.deepEqual(snapshots(),saved);
      await open();await page.waitForFunction(id=>document.querySelector('#aiSession').value===id,{},second);
      assert.equal(await page.$$eval('#aiSession option',ns=>ns.length),1);
      await page.select('#aiMode','refine');
      const before=fs.readFileSync(path.join(directory,'queries.jsonl'),'utf8');
      await send('继续生成这个视频');
      await page.waitForSelector('#aiAccept',{visible:true,timeout:30000});
      assert.equal(await value('#aiMode'),'generate');
      assert.equal(fs.readFileSync(path.join(directory,'queries.jsonl'),'utf8'),before);
      await shot('resume');
      await page.click('#aiNewChat');
      await send('制作一条夏日主题竖屏广告');
      await page.waitForFunction(()=>document.querySelector('.aiActivity').innerText.includes('10 字符'));
      await fill('.aiActivity input','改成浅蓝色');await page.click('#aiSend');
      await page.waitForFunction(()=>document.querySelector('.aiSent').textContent.includes('已发送'));
      await fill('.aiActivity input','保留标题');await shot('direct');
      await page.click('#aiSend');
      await page.waitForSelector('#aiAccept',{visible:true,timeout:40000});
      assert.equal(await page.$('.shotCard'),null);
      assert.equal(await page.$eval('#surface',n=>n.style.width),'1080px');
      assert.equal(await page.$eval('#surface',n=>n.style.height),'1920px');
      await page.click('#end');
      assert.equal(await value('#currentFrame'),await page.$eval('#currentFrame',n=>n.max));
      await page.click('#aiBefore');
      assert.equal(await page.$eval('#surface',n=>n.style.width),'640px');
      await page.click('#aiAfter');
      assert.deepEqual(errors,[]);
      console.log('PASS local RPC, streamed progress, effort, immediate updates, rename, delete, 12 shots, failure, isolated sessions and reopen');
    }catch(error){
      await shot('failure');console.log(errors,await page.$eval('#aiSheet',n=>n.innerText.slice(-300)));throw error;
    }
  });
}finally{await editor.close();}
