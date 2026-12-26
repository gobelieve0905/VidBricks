// Local editor and a test-only loopback endpoint. No daemon, Pi executable
// or model account is used.
import {copyStarter} from '../../test/starter-fixture.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {setTimeout as pause} from 'node:timers/promises';
import {shellPath} from '../../scripts/render/prepare.mjs';

const dir=fs.mkdtempSync(path.join(os.tmpdir(),'vb-window-precision-'));
const profile=path.join(dir,'profile');
process.env.VIDBRICKS_SHELL=shellPath();
process.env.HOME=process.env.USERPROFILE=process.env.VIDBRICKS_HOME=process.env.PI_CODING_AGENT_DIR=profile;
const root=path.join(dir,'draft');
let editor,endpoint;
try{
  const {startEditor}=await import('../editor.mjs');
  const {createHub}=await import('../../src/app-hub.mjs');
  const {withPage}=await import('../../scripts/render/browser.mjs');
  copyStarter(root);
  const original=fs.readFileSync(path.join(root,'vidbricks-project.json'));
  const token=randomUUID(),binding={project:{id:'sample',name:'sample',root},ready:true,token};
  const hub=createHub(new Map([[token,binding]]));
  endpoint=http.createServer(async(req,res)=>{
    if(req.headers.origin!==editor?.url||req.url!=='/refine/sync')return res.writeHead(403).end();
    res.setHeader('Access-Control-Allow-Origin',editor.url);
    if(req.method==='OPTIONS')return res.writeHead(204,{'Access-Control-Allow-Headers':'Authorization, Content-Type','Access-Control-Allow-Methods':'POST'}).end();
    if(req.headers.authorization!=='Bearer '+token)return res.writeHead(403).end();
    const chunks=[];
    for await(const chunk of req)chunks.push(chunk);
    res.end(JSON.stringify(hub.poll(binding,JSON.parse(Buffer.concat(chunks)))));
  });
  await new Promise(resolve=>endpoint.listen(0,'127.0.0.1',resolve));
  const url='http://127.0.0.1:'+endpoint.address().port;
  editor=await startEditor({directory:root,endpoint:url,hotfixes:{current:()=>undefined}});
  await withPage({job:{scene:{width:1280,height:800}},script:'window.seekFrame=()=>{}'},async({page})=>{
    const errors=[];
    page.on('pageerror',error=>errors.push(error.message));
    await page.goto(editor.url+'#vidbricks='+token);
    await page.waitForFunction(()=>!!window.vidbricks);
    let windowId;
    for(let i=0;i<100&&!windowId;i++){
      windowId=(await hub.dispatch({method:'projects'}))[0]?.windows[0]?.windowId;
      if(!windowId)await pause(100);
    }
    assert(windowId);
    const call=(method,data)=>hub.dispatch({project:'sample',windowId,method,...data});
    const target='cards:a:tile';
    await page.click('#hits [data-hit="'+target+'"]:not(.outline)');
    const {revision,scope}=await call('layers',{selectedOnly:true});
    assert.deepEqual(scope.ids,[target]);
    const add=(component,x)=>({
      layers:[{kind:'drawing',anchor:target,component,name:component,x,y:50,width:9,height:10}],
      components:[{name:component}],drawings:{'drawings/art.tsx':'export default {'+component+':()=> <div style={{width:35,height:32,background:"#ff6712"}}/>}'}
    });
    const first=await call('preview',{revision,scope,...add('StripeOne',32)});
    const second=await call('preview',{revision,candidate:first.candidate,...add('StripeTwo',46)});
    const {candidate}=await call('preview',{revision,candidate:second.candidate,operations:[{op:'layer',id:target,value:{opacity:65}}]});
    const seen=await call('video_frames',{candidate,frames:[25]});
    assert.equal(seen.content[1].type,'image');
    assert.equal((await call('apply',{revision,candidate})).saved,false);
    const changed=await call('layers',{query:'Stripe'});
    assert.equal(changed.rows.length,2);
    assert.equal(changed.dirty,true);
    assert.deepEqual(fs.readFileSync(path.join(root,'vidbricks-project.json')),original);
    assert(!fs.readdirSync(path.join(root,'src')).some(name=>name.startsWith('ai-')));
    const actual=await call('video_frames',{frames:[25]});
    assert(actual.content[1].data===seen.content[1].data);
    await page.click('#undo');
    const restored=await call('layers',{query:'Stripe'});
    assert.equal(restored.rows.length,0);
    assert.equal(restored.dirty,false);
    assert.deepEqual(errors,[]);
    console.log('窗口实测通过，点选实例、两轮自绘、候选追改、同帧画面一致、应用未保存、一次撤销。');
  });
}finally{
  await editor?.close();
  endpoint?.close();
  endpoint?.closeAllConnections();
  fs.rmSync(dir,{recursive:true,force:true,maxRetries:4,retryDelay:150});
}
