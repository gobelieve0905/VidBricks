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
  for(const name of ['Ocean','Sunset']){
    const directory=path.join(root,name);
    fs.cpSync(path.resolve(import.meta.dirname,'../../starter'),directory,{recursive:true});
    remember(directory,{composition:'LayeredScene',session:'legacy',prompt:name+' brief',result:[name+' result']});
    editors.push(await startEditor({directory}));
  }
  await withPage({script:'window.seekFrame=()=>{}',job:{scene:{width:1470,height:810}}},async({page})=>{
    for(const [i,other] of ['Sunset','Ocean'].entries()){
      await page.goto(editors[i].url);
      await page.waitForFunction(()=>window.vidbricks);
      await page.click('#assistant');
      await page.waitForFunction(()=>document.querySelectorAll('.chatRow').length===2);
      assert(await page.evaluate(()=>document.querySelector('.chatNav').getBoundingClientRect().right<=document.querySelector('.aiSessions').getBoundingClientRect().left+1));
      if(!i&&process.env.VIDBRICKS_REPORT)await (await page.$('#aiPanel')).screenshot({path:process.env.VIDBRICKS_REPORT});
      assert.equal(await page.$eval('#aiMode',n=>n.offsetWidth),0);
      assert(!(await page.$eval('#aiSheet',n=>n.innerText.includes('Agent 创作'))));
      await page.click('#aiExpand');
      assert(await page.$eval('#aiPanel',n=>n.offsetWidth>700&&n.offsetWidth<innerWidth));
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
      assert(await page.$eval('#aiPrompt',n=>!!n.closest('[inert]')));
      const link=new URL(await page.$eval('.chatJump',n=>n.href));
      assert.equal(link.origin,editors[1-i].url);
      assert.equal(link.searchParams.get('chat'),'legacy');
      const response=await fetch(editors[1-i].url+'/job');
      const {version,revision}=await response.json();
      const rename=await fetch(editors[1-i].url+'/ai',{method:'POST',headers:{Origin:editors[1-i].url,'Content-Type':'application/json'},
        body:JSON.stringify({action:'renameSession',id:'LayeredScene',session:'legacy',title:other+' renamed',version,revision})});
      assert(rename.ok);
      await page.waitForFunction(()=>document.querySelector('.chatRow')?.textContent.includes('renamed'));
      await page.click('.chatReader button');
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
