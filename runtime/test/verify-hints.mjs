import {copyStarter} from '../../test/starter-fixture.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {startEditor} from '../editor.mjs';
import {withPage} from '../../scripts/render/browser.mjs';

const root=fs.mkdtempSync(path.join(os.tmpdir(),'vb-hints-'));
let editor;
try{
  const directory=path.join(root,'fixture');
  if(process.argv[2])fs.cpSync(process.argv[2],directory,{recursive:true});
  else copyStarter(directory);
  fs.writeFileSync(path.join(directory,'public/artwork/sunrise.svg'),
    '<svg xmlns="http://www.w3.org/2000/svg" width="110" height="84"><circle cx="55" cy="42" r="18"/></svg>');
  const file=path.join(directory,'vidbricks-project.json');
  const project=JSON.parse(fs.readFileSync(file));
  const rows=project.compositions[0].objects;
  const count=process.env.VB_LARGE?1503:rows.length+12;
  while(rows.length<count)rows.splice(1,0,{...rows[0],id:'test'+rows.length,name:'背景 '+rows.length,
    pivot:rows.length<25?[320,139]:[20,20],size:[45,45]});
  fs.writeFileSync(file,JSON.stringify(project));
  editor=await startEditor({directory,hotfixes:{current:()=>undefined}});
  await withPage({script:'window.seekFrame=()=>{}',job:{scene:{width:1466,height:710}}},async({page})=>{
    await page.evaluateOnNewDocument(()=>{
      const send=window.fetch.bind(window);
      window.fetch=(url,options)=>{
        const u=new URL(url,location.href);
        if(u.origin!==location.origin||u.pathname==='/ai')throw Error('Offline test');
        return send(url,options);
      };
    });
    const errors=[];
    page.on('pageerror',error=>errors.push(error.message));
    await page.goto(editor.url);
    await page.waitForFunction(()=>window.vidbricks);
    await page.evaluate(()=>window.vidbricks.seek(26));
    const visible=async text=>{
      await page.waitForFunction(text=>{
        const node=document.querySelector('#editorHint');
        return !node.hidden&&node.textContent.includes(text);
      },{timeout:2400},text);
      return page.$eval('#editorHint',node=>{
        const rect=node.getBoundingClientRect();
        if(rect.left<0||rect.top<0||rect.right>innerWidth||rect.bottom>innerHeight)throw Error('Clipped hint');
        return node.innerText;
      });
    };
    const hidden=()=>page.waitForSelector('#editorHint',{hidden:true,timeout:1000});
    const hover=async(selector,host)=>{
      const control=await page.evaluateHandle((selector,host)=>
        (host?document.querySelector(host).shadowRoot:document).querySelector(selector),selector,host);
      await control.hover();
    };
    const tree='#agent-layers';
    const check=async(selector,title,host)=>{
      await hover(selector,host);
      assert.equal(await visible(title),title);
    };
    await check('#hand','抓手');
    await check('#select','选择');
    await check('#undo','撤销');
    await check('#libraryDock','面板位置');
    await check('.magnet','关闭智能吸附',tree);
    await check('.row .info button:nth-child(3)','独显图层',tree);
    await check('#collapse','收起属性面板','#panel');
    await hover('#export');
    await page.focus('#hand');
    await new Promise(resolve=>setTimeout(resolve,500));await hidden();
    const [x,y]=await page.$eval('#hits [data-hit="scene:artwork"]',el=>{
      const r=el.getBoundingClientRect();return [r.left+r.width/2,r.top+r.height/2];
    });
    const selection=()=>page.$$eval('#hits .outline',els=>els.map(el=>el.dataset.hit));
    await page.mouse.click(x+35,y);
    assert.notDeepEqual(await selection(),['scene:artwork']);
    await page.mouse.click(x,y);
    assert.deepEqual(await selection(),['scene:artwork']);
    await page.mouse.click(x,y,{button:'right'});
    await page.waitForSelector('.layerList button',{visible:true,timeout:2000});
    await page.type('.layerChoices input','背景 15');
    assert.equal(await page.$$eval('.layerList button',rows=>rows.length),1);
    await page.hover('.layerList button:last-child');
    await page.waitForSelector('#hits .hovered',{timeout:1000});
    await page.keyboard.press('Escape');
    assert.deepEqual(await selection(),['scene:artwork']);
    await page.keyboard.down('Alt');await page.mouse.click(x,y);await page.keyboard.up('Alt');
    assert.notDeepEqual(await selection(),['scene:artwork']);
    await page.mouse.click(x,y);
    await page.mouse.click(x,y,{button:'right'});
    await page.click('.layerChoices > button');
    await page.mouse.click(x,y);
    assert.notDeepEqual(await selection(),['scene:artwork']);
    const tile='#hits [data-hit="cards:b:tile"]:not(.outline)';
    await page.click(tile);await page.click(tile);
    assert.deepEqual(await selection(),['cards:b:tile']);
    assert.ok(await page.evaluate(()=>document.querySelector('#agent-layers').shadowRoot.querySelector('.back')));
    await page.keyboard.press('Escape');
    const center=()=>page.$eval(tile,el=>{const r=el.getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2];});
    const [tx,ty]=await center();
    await page.mouse.move(tx,ty);await page.keyboard.down('Alt');await page.mouse.down();
    await page.mouse.move(tx+15,ty+7,{steps:3});await page.mouse.up();await page.keyboard.up('Alt');
    assert.ok((await center())[0]>tx+10);
    await page.click('#undo');
    page.on('dialog',dialog=>dialog.accept());
    await page.evaluate(()=>sessionStorage.setItem('vidbricks.language.editor','en'));
    await page.evaluateOnNewDocument(()=>Object.defineProperty(navigator,'platform',{value:'Win32'}));
    await page.setViewport({width:980,height:680});
    await page.reload();
    await page.waitForFunction(()=>window.vidbricks);
    await check('#launcher','Search commands');
    assert.deepEqual(errors,[]);
    console.log('PASS icon hints and stacked selection');
  });
}finally{await editor?.close();fs.rmSync(root,{recursive:true,force:true});}
