import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {withPage} from '../../scripts/render/browser.mjs';

const root=fs.mkdtempSync(path.join(os.tmpdir(),'vb-chats-'));
process.env.VIDBRICKS_HOME=root;
const {startEditor}=await import('../editor.mjs');
const {remember}=await import('../assistant.mjs');
const editors=[];
try{
  const projects=['Ocean','Sunset'];
  for(const name of projects){
    const directory=path.join(root,name);
    fs.cpSync(path.resolve(import.meta.dirname,'../../starter'),directory,{recursive:true,filter:source=>path.basename(source)!=='.vidbricks'});
    for(let i=0;i<12;i++)remember(directory,{composition:'LayeredScene',session:'legacy',
      prompt:name==='Ocean'?'观察海岸线 '+i:'访谈旁白 '+i,
      activity:[{phase:'tool',tool:'video_frames'}],
      action:'consult',result:name==='Ocean'?'核对船只与港口的相对位置。':'匹配字幕时间，保留环境声。'});
    remember(directory,{composition:'LayeredScene',session:'legacy',prompt:name+' brief',result:[name+' result']});
    editors.push(await startEditor({directory}));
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
      append('复查首帧');
      await page.waitForFunction(()=>document.querySelector('.aiLog').innerText.includes('复查首帧'));
      assert.deepEqual(await page.$eval(body,main=>[main.scrollTop,window.firstTrace.isConnected,window.firstTrace.open,
        document.activeElement===window.firstTrace.querySelector('summary'),getSelection().toString()===window.selectedReply]),[0,true,true,true,true]);
      const latest='#aiLatest';
      await page.waitForSelector(latest,{visible:true});
      if(process.env.VB_SCREENSHOTS)await (await page.$('#aiPanel')).screenshot({path:path.join(process.env.VB_SCREENSHOTS,'reading.png')});
      await page.focus(latest);await page.keyboard.press('Enter');
      await page.waitForSelector(latest,{hidden:true});
      assert(await page.$eval(body,n=>n.contains(document.activeElement)&&n.scrollHeight-n.clientHeight-n.scrollTop<2));
      await page.focus('.chatRow[aria-current=true]');
      append('再看末帧');
      await page.waitForFunction(()=>document.querySelector('.aiLog').innerText.includes('再看末帧'));
      assert(await page.$eval(body,n=>n.scrollHeight-n.clientHeight-n.scrollTop<2));
      assert(await page.$eval('.chatRow[aria-current=true]',n=>document.activeElement===n));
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
  fs.rmSync(root,{recursive:true,force:true});
}
