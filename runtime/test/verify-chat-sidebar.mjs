import './offline-environment.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {withPage} from '../../scripts/render/browser.mjs';
import {copyStarter} from '../../test/starter-fixture.mjs';
import {startEditor} from '../editor.mjs';
import {remember} from '../assistant.mjs';
import {openChats} from '../open-chats.mjs';

const root=fs.realpathSync(process.env.VIDBRICKS_HOME);
const editors=[];
try{
  const projects=['Ocean','Sunset'];
  for(const name of projects){
    const directory=copyStarter(path.join(root,name));
    for(let i=0;i<63;i++)remember(directory,{composition:'LayeredScene',session:'legacy',
      prompt:name==='Ocean'?'观察海岸线 '+i:'访谈旁白 '+i,
      activity:[{phase:'tool',tool:'video_frames'}],
      action:'consult',result:name==='Ocean'?'核对船只与港口的相对位置。':'匹配字幕时间，保留环境声。'});
    remember(directory,{composition:'LayeredScene',session:'legacy',prompt:name+' brief',result:[name+' result']});
    editors.push(await startEditor({directory,hotfixes:{current:()=>undefined}}));
  }
  await withPage({script:'window.seekFrame=()=>{}',job:{scene:{width:1470,height:810}}},async({page})=>{
    for(const [i,other] of ['Sunset','Ocean'].entries()){
      await page.goto(editors[i].url);
      await page.waitForFunction(()=>window.vidbricks);
      await page.click('#assistant');
      await page.waitForFunction(()=>document.querySelectorAll('.chatRow').length===2);
      const body='#aiSheet .chatPage>.dialogBody';
      await page.waitForFunction(sel=>document.querySelector(sel)?.scrollTop>0,{},body);
      await page.$eval(body,main=>{
        const trace=main.querySelector('.aiTrace');
        trace.open=true;
        window.firstTrace=trace;
        main.scrollTop=0;
        trace.querySelector('summary').focus({preventScroll:true});
        const selection=getSelection();
        selection.selectAllChildren(main.querySelector('.aiAnswer'));
        window.selectedReply=selection.toString();
      });
      // A write from another window reloads history while reading an older reply.
      const append=prompt=>remember(path.join(root,projects[i]),{composition:'LayeredScene',session:'legacy',prompt,result:'已核对'});
      // The sidebar has already observed the new revision. A transient
      // failure of the history endpoint must not require another write.
      await page.evaluate(network=>{
        const fetch=window.fetch;
        window.historyReads=0;
        window.fetch=async(url,options)=>{
          if(url==='/chats'&&window.listOffline)return new Response('offline',{status:503});
          const res=await fetch(url,options);
          if(url==='/ai'&&JSON.parse(options.body).action==='history'&&
            (await res.clone().json()).turns.some(turn=>turn.prompt==='复查首帧')){
            window.historyReads++;
            if(window.historyReads===1){
              if(network)throw new TypeError('History connection dropped');
              return Response.json({historyUnavailable:true,turns:[]});
            }
          }
          return res;
        };
      },i===1);
      append('复查首帧');
      await page.waitForFunction(()=>window.historyReads>0);
      await page.waitForFunction(()=>document.querySelector('.aiLog').innerText.includes('复查首帧'),{timeout:10000});
      assert.equal(await page.evaluate(()=>window.historyReads),2);
      assert(await page.$eval('.aiSessions>output.warning',n=>n.hidden));
      assert.deepEqual(await page.$eval(body,main=>[main.scrollTop,window.firstTrace.isConnected,window.firstTrace.open,
        document.activeElement===window.firstTrace.querySelector('summary'),getSelection().toString()===window.selectedReply]),[0,true,true,true,true]);
      const latest='#aiLatest';
      await page.waitForSelector(latest,{visible:true});
      if(process.env.VB_SCREENSHOTS)await (await page.$('#aiPanel')).screenshot({path:path.join(process.env.VB_SCREENSHOTS,'reading.png')});
      await page.focus(latest);await page.keyboard.press('Enter');
      await page.waitForSelector(latest,{hidden:true});
      assert(await page.$eval(body,n=>n.contains(document.activeElement)&&n.scrollHeight-n.clientHeight-n.scrollTop<2));
      await page.focus('.chatRow[aria-current=true]');
      await page.evaluate(()=>{window.listOffline=true;});
      await page.waitForSelector('.chatListStatus',{visible:true});
      assert(await page.$eval('.chatRow[aria-current=true]',n=>document.activeElement===n));
      assert(await page.$eval('.chatListStatus',n=>n.scrollWidth<=n.clientWidth&&n.clientHeight<36));
      if(process.env.VB_SCREENSHOTS)await (await page.$('#aiPanel')).screenshot({path:path.join(process.env.VB_SCREENSHOTS,'list-offline.png')});
      append('再看末帧');
      await page.evaluate(()=>{window.listOffline=false;});
      await page.waitForSelector('.chatListStatus',{hidden:true});
      await page.waitForFunction(()=>document.querySelector('.aiLog').innerText.includes('再看末帧'));
      assert(await page.$eval(body,n=>n.scrollHeight-n.clientHeight-n.scrollTop<2));
      assert(await page.$eval('.chatRow[aria-current=true]',n=>document.activeElement===n));
      // A failed transcript read must not hide work in another editor or
      // clear the messages that the reader already has on screen.
      const directory=path.join(root,projects[i]);
      const file=path.join(directory,'.vidbricks','conversation','history.json');
      const original=fs.readFileSync(file);
      const sibling=openChats(directory,Number(new URL(editors[i].url).port));
      try{
        fs.writeFileSync(file,'{');
        const finish=sibling.track({action:'consult',id:'LayeredScene',session:'legacy',prompt:'进度查询'});
        finish.update({phase:'commentary',text:'仍在检查这次修改'});
        await page.waitForFunction(()=>document.querySelector('.aiLog').innerText.includes('仍在检查这次修改'));
        assert(await page.$eval('.aiLog',n=>n.innerText.includes('再看末帧')));
        assert(await page.$eval('.aiSessions>output.warning',n=>!n.hidden));
        finish();
      }finally{
        fs.writeFileSync(file,original);
        sibling.close();
      }
      await page.waitForFunction(()=>document.querySelector('.aiSessions>output.warning').hidden&&
        !document.querySelector('.aiLog').innerText.includes('仍在检查这次修改'));
      assert(await page.$eval('.aiLog',n=>n.innerText.includes('再看末帧')));
      const checkLabels=()=>page.$$eval('.chatTree .chatLine',lines=>lines.every(line=>{
        const label=line.querySelector('span').getBoundingClientRect(),name=line.querySelector('button'),
          status=name.querySelector('small').getBoundingClientRect(),box=line.getBoundingClientRect();
        return label.width>=box.width*.7&&label.bottom<=status.top+1&&
          Array.from(line.children).slice(1).every(button=>{
            const rect=button.getBoundingClientRect();
            return rect.width>=24&&rect.left>=status.right-1&&rect.top>=label.bottom-1&&rect.right<=box.right+1;
          });
      }));
      assert(await checkLabels(),'project and chat names need room above the actions');
      await page.focus('.chatFolder');await page.keyboard.press('Enter');
      assert(await page.$eval('.chatFolder',n=>document.activeElement===n&&n.ariaExpanded==='false'));
      await page.keyboard.press('Enter');
      assert(await page.$eval('.chatFolder',n=>document.activeElement===n&&n.ariaExpanded==='true'));
      if(process.env.VB_SCREENSHOTS)await (await page.$('#aiPanel')).screenshot({path:path.join(process.env.VB_SCREENSHOTS,'history.png')});
      assert(await page.evaluate(()=>document.querySelector('.chatNav').getBoundingClientRect().right<=document.querySelector('.aiSessions').getBoundingClientRect().left+1));
      if(!i&&process.env.VIDBRICKS_REPORT)await (await page.$('#aiPanel')).screenshot({path:process.env.VIDBRICKS_REPORT});
      assert.equal(await page.$eval('#aiMode',n=>n.offsetWidth),0);
      assert(!(await page.$eval('#aiSheet',n=>n.innerText.includes('Agent 创作'))));
      await page.click('#aiExpand');
      assert(await page.$eval('#aiPanel',n=>n.offsetWidth>700&&n.offsetWidth<innerWidth));
      assert(await checkLabels());
      await page.click('#aiExpand');
      await page.click('#aiManage');await page.click('#aiPin');
      await page.waitForFunction(()=>document.querySelector('.chatRow').innerText.includes('↑'));
      await page.click('#aiManage');await page.click('#aiArchive');
      await page.waitForSelector('.chatArchives');await page.click('.chatArchives');
      assert(await page.$eval('.chatRow',n=>n.innerText.includes('▤')));
      await page.click('#aiManage');await page.click('#aiArchive');
      await page.waitForSelector('.chatArchives',{hidden:true});
      await page.type('#aiPrompt','draft');
      await page.type('.chatNav input',other);
      assert.equal(await page.$$eval('.chatRow',rows=>rows.length),1);
      await page.click('.chatRow');
      await page.waitForFunction(name=>document.querySelector('.chatReader').innerText.includes(name+' result'),{},other);
      assert(await page.$eval('.chatReader button',n=>document.activeElement===n));
      assert(await page.$eval('#aiPrompt',n=>!!n.closest('[inert]')));
      const link=new URL(await page.$eval('.chatJump',n=>n.href));
      assert.equal(link.origin,editors[1-i].url);
      assert.equal(link.searchParams.get('chat'),'legacy');
      const readCount=()=>page.$$eval('.chatReader article',nodes=>nodes.length);
      const older='.chatReader .chatEarlier';
      assert.equal(await readCount(),30);
      assert.match(await page.$eval('.chatReader>strong',n=>n.textContent),/LayeredScene/);
      await page.evaluate(()=>{
        const fetch=window.fetch;
        window.fetch=(url,opts)=>{
          if(url==='/chats'&&JSON.parse(opts.body).skip>0){
            window.fetch=fetch;
            return Promise.reject(new Error('Temporary disconnection'));
          }
          return fetch(url,opts);
        };
      });
      await page.focus(older);await page.keyboard.press('Enter');
      await page.waitForFunction(()=>document.querySelector('.chatNotice').innerText.length>0);
      assert.equal(await readCount(),30);
      assert(await page.$eval(older,n=>!n.disabled&&document.activeElement===n));
      await page.$eval(older,n=>{
        window.anchor=n.nextElementSibling;
        window.topBefore=window.anchor.getBoundingClientRect().top;
      });
      await page.click(older);
      await page.waitForFunction(()=>document.querySelectorAll('.chatReader article').length===60);
      assert(await page.evaluate(()=>Math.abs(window.anchor.getBoundingClientRect().top-window.topBefore)<2));
      await page.focus(older);await page.keyboard.press('Enter');
      await page.waitForSelector(older,{hidden:true});
      assert(await page.$eval('.chatReader .aiLog',n=>n.contains(document.activeElement)));
      const count=await readCount();
      assert(count>60);
      assert.match(await page.$eval('.chatReader article p',n=>n.innerText),/ 0$/);
      if(process.env.VB_SCREENSHOTS)await (await page.$('#aiPanel')).screenshot({path:path.join(process.env.VB_SCREENSHOTS,'earlier.png')});
      append('本窗口的改动不应影响另一工程的阅读位置');
      await page.waitForFunction(()=>[...document.querySelectorAll('.aiLog:not(.chatReader .aiLog)')].some(n=>n.textContent.includes('本窗口的改动')));
      assert.equal(await readCount(),count);
      assert(await page.evaluate(()=>window.anchor.isConnected));
      remember(path.join(root,other),{composition:'LayeredScene',session:'legacy',prompt:'另一窗口同步修改',result:'已核对'});
      await page.waitForSelector('.chatReload');
      assert.equal(await readCount(),count);
      await page.click('.chatReload');
      await page.waitForFunction(()=>document.querySelector('.chatReader').textContent.includes('另一窗口同步修改'));
      assert.equal(await readCount(),30);
      page.once('dialog',dialog=>dialog.accept(other+' renamed'));
      await page.click('.chatReader .chatActions button');
      await page.waitForFunction(()=>document.querySelector('.chatRow')?.textContent.includes('renamed'));
      await page.click('.chatReader button');
      assert(await page.$eval('.chatNav input',n=>document.activeElement===n));
      assert.equal(await page.$eval('#aiPrompt',n=>n.value),'draft');
      assert(!await page.$eval('.aiLog', (n,name)=>n.innerText.includes(name),other));
      if(!i){
        await page.goto(link.href);
        await page.waitForFunction(()=>document.querySelector('#aiSession')?.title==='Sunset renamed');
      }
      if(i===1){
        const peer=editors.shift();
        await peer.close();
        await page.waitForSelector('.chatEmpty');
      }
    }
    console.log('PASS bidirectional project history, identical session IDs, search, read-only isolation, drafts and close');
  });
}finally{
  for(const editor of editors)await editor.close();
}
