import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StreamableHTTPClientTransport} from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import {fixture} from './creation-case.mjs';
import {readJson,saveJson} from '../../src/files.mjs';
import {serveMcp} from '../../src/mcp.mjs';
import {liveProduction,releaseDraft} from '../../src/live-production.mjs';

const json=reply=>JSON.parse(reply.content[0].text);
const images=reply=>reply.content.filter(item=>item.type==='image');
const settings={width:640,height:360,fps:30,seconds:3};
const examples=[
  {name:'展览海报',prompt:'静态海报，深色背景的中央放一个橙色菱形，静音。',
    kind:'visual',goal:'菱形居中可见',finding:'橙色菱形位于画面中央',frames:[33],
    mark:'<path fill="#ff852a" d="M0 -60L60 0L0 60L-60 0Z"/>',positions:[320,320]},
  {name:'航海动画',prompt:'小船从左向右航行，静音。',
    kind:'change',goal:'小船横向移动',finding:'小船先在左侧，随后驶向右侧',frames:[11,77],
    mark:'<path fill="#80dbed" d="M-70 20H70L40 45H-40Z"/><path fill="#fff" d="M0 10V-65L55 10Z"/>',
    positions:[110,530]}
];

async function openProject(root){
  const server=await serveMcp({root,port:0});
  const client=new Client({name:'design-proof',version:'1'});
  const close=async()=>{
    try{await client.close();}
    finally{server.closeAllConnections();await new Promise(done=>server.close(done));}
  };
  try{
    const {url}=readJson(path.join(root,'.vidbricks-mcp-'+server.address().port+'.json'));
    await client.connect(new StreamableHTTPClientTransport(new URL(url)));
    return {call:(name,args)=>client.callTool({name,arguments:args}),close};
  }catch(error){await close();throw error;}
}

for(const example of examples)for(const surface of ['窗口','工程 MCP']){
  test(surface+' · '+example.name+' 按已确认稿核对本版画面，改动后重新取证',async t=>{
    const root=fs.mkdtempSync(path.join(os.tmpdir(),'vb-design-proof-'));
    const w={};
    let project,applied;
    t.after(async()=>{
      releaseDraft(w);
      try{await project?.close();}
      finally{fs.rmSync(root,{recursive:true,force:true,maxRetries:3});}
    });
    const {doc,id}=fixture(root,false);
    const scene=doc.manifest.compositions[0];
    scene.objects=[];scene.timing.events=[];
    const file=path.join(root,'vidbricks-project.json');
    saveJson(file,doc.manifest);
    const {prompt,goal,kind,mark,frames,finding,positions:[start,end]}=example;
    const art=(name,body)=>fs.writeFileSync(path.join(root,'public',name+'.svg'),
      '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360">'+body+'</svg>');
    const background='<rect width="640" height="360" fill="#142d40"/>';
    art('subject','<g transform="translate(320 180)">'+mark+'</g>');
    art('first',background+`<g transform="translate(${start} 180)">${mark}</g>`);
    art('detail',background+`<g transform="translate(${end} 180) scale(${start===end?2:1})">${mark}</g>`);
    const snap={...doc,composition:id,production:true,base:1,generation:1};
    if(surface==='工程 MCP')project=await openProject(root);
    const invoke=project?.call??((method,args)=>liveProduction(root,w,snap,{method,...args},message=>{
      applied=message.manifest;
      return {applied:true};
    }));
    const call=async(name,args={})=>{
      const reply=await invoke(name,args);
      if(reply.isError)throw Error(reply.content[0].text);
      return reply;
    };
    const workspace=(action,args)=>call('video_workspace',{action,...args});
    const write=(color='#142d40')=>call('video_write',{path:'scene.json',content:JSON.stringify({
      objects:[
        {id:'back',kind:'rectangle',size:[640,360],pivot:[320,180],props:{tint:color,radius:0}},
        {id:'subject',kind:'image',path:'subject.svg',size:[640,360],pivot:[start,180],
          ...(start===end?{}:{keys:[{f:0,x:0},{f:89,x:end-start}]})}
      ],soundtrack:false
    })});
    const tryApply=async()=>{
      await call('video_proposal');
      return call('video_apply');
    };
    const verify=(revision,observed,ids=['subject'])=>call('video_verify',{review:{
      revision,pass:true,evidence:{},outcomes:[{frames:observed,finding,pass:true,ids}]
    }}).then(json);
    await call('video_begin',{prompt,settings,autoSound:false});
    const paths=[];
    for(const name of ['first','detail']){
      paths.push('work/'+name+'.png');
      await workspace('capture',{source:name+'.svg',frame:0,path:paths.at(-1)});
    }
    const shown=await workspace('present',{paths,outcomes:[{goal,kind}]});
    const {status,designRevision}=json(shown);
    assert.equal(status,'awaiting_user');
    assert.ok(designRevision);
    const pictures=images(shown);
    assert.equal(pictures.length,2);
    assert.notEqual(pictures[0].data,pictures[1].data);
    await assert.rejects(write(),/确认|设计稿/);
    await workspace('acknowledge',{designRevision});
    await write();
    await assert.rejects(tryApply(),/video_verify/);
    const pick=async()=>json(await call('video_pick',{source:'draft',frames})).revision;
    const revision=await pick();
    // The agent's claim alone cannot substitute for a real full-frame read.
    const bad=await verify(revision,[...frames.slice(0,-1),37]);
    assert.equal(bad.delivery.status,'unverified');
    await assert.rejects(tryApply(),/video_pick|全幅画面/);
    if(kind==='change'){
      const wrongSubject=await verify(revision,frames,['back']);
      assert.equal(wrongSubject.delivery.status,'unverified');
      await assert.rejects(tryApply(),/主体/);
    }
    const good=await verify(revision,frames);
    assert.equal(good.delivery.status,'passed',JSON.stringify(good.delivery));
    await write('#193047');
    await assert.rejects(tryApply(),/video_verify/);
    assert.equal(applied,undefined);
    assert.deepEqual(readJson(file),doc.manifest);
    const updated=await pick();
    assert.notEqual(updated,revision);
    await assert.rejects(verify(revision,frames),/版本|变化|过期/);
    const final=await verify(updated,frames);
    assert.equal(final.delivery.status,'passed',JSON.stringify(final.delivery));
    await tryApply();
    const saved=project?readJson(file):applied;
    assert.equal(saved.compositions[0].objects.find(o=>o.id==='back').props.tint,'#193047');
    if(!project)assert.deepEqual(readJson(file),doc.manifest);
  });
}
