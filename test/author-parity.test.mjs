import assert from 'node:assert/strict';
import {loopbackTest} from './loopback.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StreamableHTTPClientTransport} from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import {fixture} from '../runtime/test/creation-case.mjs';
import {hash,readJson,saveJson} from '../src/files.mjs';
import {serveMcp} from '../src/mcp.mjs';
import {liveProduction} from '../src/live-production.mjs';

async function projectClient(root){
  const server=await serveMcp({root,port:0});
  const client=new Client({name:'author-parity',version:'1'});
  async function close(){
    try{await client.close();}
    finally{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
  }
  try{
    const {url}=readJson(path.join(root,'.vidbricks-mcp-'+server.address().port+'.json'));
    await client.connect(new StreamableHTTPClientTransport(new URL(url)));
    return {call:(name,args)=>client.callTool({name,arguments:args}),close};
  }catch(error){await close();throw error;}
}

const script=`
const task=JSON.parse(await vb.readText('project/task.json'));
const {fps,seconds}=JSON.parse(await vb.readText('project/settings.json'));
const {start,end}=JSON.parse(await vb.readText('work/motion.json'));
const [asset]=task.required;
const svg=await vb.readText('assets/'+asset);
if(!svg.includes('<circle')||(await vb.readBytes('work/product.png')).length<100)
  throw Error('缺少原件或指定帧');
const makeLayer=(id,x,y)=>({id,kind:'image',path:asset,size:[80,80],pivot:[x,y],
  keys:[{f:0,x:0},{f:fps*seconds-1,x:end-start}]});
const objects=[];
for(let i=0;i<2;i++)objects.push(makeLayer('orb-'+i,start,96+i*152));
await vb.writeText('work/result.json',JSON.stringify({objects}));
`;
const json=reply=>JSON.parse(reply.content[0].text);
const picture=reply=>reply.content.find(c=>c.type==='image')?.data;

loopbackTest('窗口与工程 MCP 用同一工具链读原件、运行脚本、暂存源文件、抽帧验收，互不共享工作区且原件不变',async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'vb-author-parity-'));
  let client;
  t.after(async()=>{
    try{await client?.close();}
    finally{fs.rmSync(root,{recursive:true,force:true,maxRetries:3});}
  });
  const {doc,id}=fixture(root,false);
  const scene=doc.manifest.compositions[0];
  scene.objects=[];scene.timing.events=[];
  saveJson(path.join(root,'vidbricks-project.json'),doc.manifest);
  const originals=()=>['vidbricks-project.json','vidbricks-refine.json','public/gel-1.svg'].map(
    name=>hash(fs.readFileSync(path.join(root,name))));
  const before=originals();
  client=await projectClient(root);
  const w={},snap={...doc,composition:id,production:true,base:1,generation:1};
  const windowCall=(method,args)=>liveProduction(root,w,snap,{method,...args},()=>assert.fail('只应暂存'));
  const task={autoSound:true,reviewProfile:'game-ad',prompt:'制作一条休闲游戏广告，三秒动画，两个图层',required:['gel-1.svg'],settings:{width:640,height:360,fps:30,seconds:3}};
  const drafts=[];
  for(const request of [client.call,windowCall]){
    const call=async(name,args={})=>{
      const reply=await request(name,args);
      if(reply.isError)throw Error(reply.content[0].text);
      return reply;
    };
    const workspace=(action,args)=>call('video_workspace',{action,...args});
    await call('video_begin',task);
    const status=json(await workspace('status'));
    assert(status.languages.includes('javascript'));
    assert.equal(status.files,0);
    const asset=await workspace('capture',{source:'gel-1.svg',frame:0,path:'work/product.png'});
    assert(picture(asset)?.length>100);
    assert.equal(picture(await workspace('view',{path:'work/product.png'})),picture(asset));
    await workspace('write',{path:'work/motion.json',content:'{"start":120,"end":430}'});
    const run=json(await call('video_run',{language:'javascript',source:script,assets:['gel-1.svg']}));
    assert.equal(run.code,0);
    assert.deepEqual(run.changed,['work/result.json']);
    const file=json(await workspace('list')).find(item=>item.path==='work/result.json');
    assert(file?.revision);
    const generated=json(await workspace('read',{path:file.path,fileRevision:file.revision}));
    assert.deepEqual(generated.objects.map(n=>n.id),['orb-0','orb-1']);
    assert.equal(generated.objects[0].keys[1].f,89);
    const submit={path:file.path,target:'scene.json',fileRevision:file.revision,sceneRevision:status.sceneRevision};
    await assert.rejects(call('video_stage_file',{...submit,fileRevision:'stale'}),/工作文件已变化/);
    await call('video_stage_file',submit);
    await assert.rejects(call('video_stage_file',submit),/工作稿已变化/);
    const staged=json(await call('video_read',{path:'scene.json'}));
    assert.deepEqual(staged.objects.filter(n=>n.kind!=='audio'&&!n.audio).map(n=>n.id),['orb-0','orb-1']);
    assert(staged.objects.some(n=>n.kind==='audio'||n.audio));
    const frame=await workspace('capture',{source:'draft',frame:37,path:'work/preview.png'});
    assert(picture(frame)?.length>100);
    assert.equal(picture(await workspace('view',{path:'work/preview.png'})),picture(frame));
    const report=json(await call('video_verify'));
    const evidence=json(await call('video_task',{section:'evidence'}));
    assert.equal(evidence.counts.writes,1);
    assert.equal(evidence.counts.calculations,1);
    assert.equal(evidence.sources[0].asset,'gel-1.svg');
    assert.deepEqual(evidence.drafts[0].frames,[37]);
    assert.equal(report.revision,evidence.drafts[0].revision);
    assert.equal(report.validation.structure,'passed');
    assert.equal(report.validation.audio.status,'passed');
    assert(report.validation.audio.peak>0);
    assert(!report.quality.passed&&!report.frames.includes(37));
    const frames=[37,report.frames.at(-1)];
    const review={revision:report.revision,pass:true,issues:[],
      evidence:Object.fromEntries(['gameplay','art','motion','creative'].map(k=>
        [k,{pass:true,frames,finding:'两个球分别位于上下两行，向右运动'}]))};
    const reviewed=json(await call('video_verify',{review}));
    assert(reviewed.quality.passed,JSON.stringify(reviewed.quality.issues));
    assert.deepEqual(reviewed.quality.evidence.motion.frames,frames);
    drafts.push({generated,frame:hash(picture(frame))});
    assert.deepEqual(originals(),before);
    assert(!fs.existsSync(path.join(root,'work')));
    assert(!fs.existsSync(path.join(root,'scene.json')));
  }
  assert.deepEqual(drafts[0],drafts[1]);
  assert(w.stage);
  await windowCall('video_discard',{revision:w.stage.revision,keepWork:true});
  await client.call('video_discard',{keepWork:true});
  for(const request of [client.call,windowCall]){
    const brief=json(await request('video_task',{section:'instruction'}));
    assert.equal(brief.prompt,task.prompt);
    const files=json(await request('video_workspace',{action:'list'}));
    assert(files.some(f=>f.path==='work/result.json'));
    assert.equal(json(await request('video_task',{section:'evidence'})).counts.writes,1);
    await request('video_write',{path:'scene.json',content:JSON.stringify(drafts[0].generated)});
  }
  assert(w.stage);
  await windowCall('video_discard',{revision:w.stage.revision});
  await client.call('video_discard',{});
  for(const request of [client.call,windowCall])
    assert.deepEqual(json(await request('video_workspace',{action:'list'})),[]);
  assert.deepEqual(originals(),before);
});
