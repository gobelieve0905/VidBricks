import {copyStarter} from '../../test/starter-fixture.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {startEditor} from '../editor.mjs';
import {withPage} from '../../scripts/render/browser.mjs';

const root=fs.mkdtempSync(path.join(os.tmpdir(),'vb-zoom-'));
let editor;
try{
  const directory=path.join(root,'fixture');
  if(process.argv[2])fs.cpSync(process.argv[2],directory,{recursive:true});
  else copyStarter(directory);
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
    await page.goto(editor.url);
    await page.waitForFunction(()=>window.vidbricks);
    await page.evaluate(()=>window.vidbricks.seek(26));
    const read=()=>page.evaluate(()=>{
      const rect=el=>document.querySelector(el).getBoundingClientRect().toJSON();
      return {zoom:document.querySelector('#zoom').value,scale:visualViewport.scale,
        surface:rect('#surface'),toolbar:rect('#transport'),viewport:rect('#viewport')};
    });
    const initial=await read(),r=initial.surface;
    const x=Math.round(r.left+r.width*.34),y=Math.round(r.top+r.height*.65);
    const client=await page.createCDPSession();
    await client.send('Input.synthesizePinchGesture',{x,y,scaleFactor:1.65,gestureSourceType:'mouse'});
    const after=await read();
    console.log('page scale',after.scale,'canvas',initial.zoom,after.zoom);
    assert.equal(after.scale,1);
    assert.deepEqual(after.toolbar,initial.toolbar);
    assert(after.surface.width>r.width*1.2);
    const ratio=after.surface.width/r.width;
    assert(Math.abs(after.surface.left+(x-r.left)*ratio-x)<1);
    assert(Math.abs(after.surface.top+(y-r.top)*ratio-y)<1);
    await page.mouse.move(x,y);
    await page.mouse.wheel({deltaY:65});
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    assert.equal((await read()).zoom,after.zoom);
    await client.send('Input.synthesizePinchGesture',{x,y,scaleFactor:.75,gestureSourceType:'mouse'});
    const smaller=await read();
    assert.equal(smaller.scale,1);
    assert(smaller.surface.width<after.surface.width);
    await page.keyboard.press('0');
    const reset=await read();
    assert.equal(reset.zoom,'fit');
    assert.deepEqual(reset.surface,r);
    await page.select('#zoom','100');
    assert.equal((await read()).zoom,'100');
    const ruler=await page.evaluate(()=>{
      const rect=document.querySelector('#agent-layers').shadowRoot.querySelector('.ruler .track').getBoundingClientRect();
      return {x:rect.left+rect.width*.45,y:rect.top+10};
    });
    await page.mouse.move(ruler.x,ruler.y);
    await page.keyboard.down('Control');
    await page.mouse.wheel({deltaY:-80});
    await page.keyboard.up('Control');
    await page.waitForFunction(()=>document.querySelector('#agent-layers').shadowRoot.querySelector('.tree').scrollLeft>0,
      {timeout:4000});
    assert.equal((await read()).zoom,'100');
    assert.equal((await read()).scale,1);
    console.log('PASS canvas zoom and timeline isolation');
  });
}finally{await editor?.close();fs.rmSync(root,{recursive:true,force:true});}
