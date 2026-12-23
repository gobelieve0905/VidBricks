import {readFileSync} from 'node:fs';
import {windowLayerReply} from '../src/layer-tools.mjs';
import {test} from 'node:test';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createHub} from '../src/app-hub.mjs';
import {readRefinement} from '../src/refine-store.mjs';
import {setImmediate as tick} from 'node:timers/promises';

test('draft edits address one window, reject old revision and leave disk and second project unchanged',async()=>{
 const stores=new Map(),hub=createHub(stores);
 const root=fileURLToPath(new URL('../starter/',import.meta.url)),base=readRefinement(root);
 function editor(id){
  const b={project:{root,id,name:id},ready:true,token:randomUUID()};stores.set(b.token,b);
  const windowId=randomUUID(),composition='LayeredScene';let generation=1;
  let values={...base.values,positions:{'scene:title':[31,0]}};
  const poll=reply=>hub.poll(b,{windowId,composition,dirty:true,reply});poll();
  return {windowId,get:()=>values,async request(query){
   const task=hub.dispatch({project:id,windowId,...query});
   const snap=poll();assert.equal(snap.type,'snapshot');
   poll({id:snap.id,values,generation,composition,selection:['scene:title'],base:base.revision,frame:12,dirty:true});
   const guarded=task.catch(e=>e);await tick();const cmd=poll();
   if(cmd.type==='apply'){assert.equal(cmd.generation,generation++);values=cmd.values;poll({id:cmd.id,applied:true})}
   const result=await guarded;if(result instanceof Error)throw result;return result;
  }};
 }
 const a=editor('a'),b=editor('b');assert.equal((await hub.dispatch({method:'projects'})).length,2);
 await assert.rejects(hub.dispatch({method:'selection'}),/唯一/);
 const q=await a.request({method:'layers'});assert.equal(q.frame,12);assert.deepEqual(q.selection,['scene:title']);
 const selected=await a.request({method:'layers',selectedOnly:true});
 assert.deepEqual(selected.rows,q.rows.filter(row=>row.id==='scene:title'));
 assert.equal(selected.revision,q.revision);
 const edit={revision:q.revision,operations:[{id:'scene:title',op:'move',value:[10,0]}]};
 const preview=await a.request({...edit,method:'preview',summary:true,limit:1});
 assert.equal(preview.rows.length,q.rows.length);assert.equal(preview.summary,undefined);assert.equal(a.get().positions['scene:title'][0],31);
 const applied=await a.request({...edit,method:'apply'});assert.equal(a.get().positions['scene:title'][0],41);
 assert.equal(applied.checkpoint.status,'complete');
 assert.ok(applied.changes.length);
 await assert.rejects(()=>a.request({...edit,method:'apply'}),/变化/);
 await assert.rejects(()=>b.request({...edit,method:'apply'}),/变化/);
 assert.equal(b.get().positions['scene:title'][0],31);assert.deepEqual(readRefinement(root),base);
 editor('a');await assert.rejects(()=>hub.dispatch({method:'layers',project:'a'}),/windowId/);
});

function precisionEditor(t){
  const stores=new Map(),hub=createHub(stores);
  const root=fileURLToPath(new URL('../starter/',import.meta.url)),base=readRefinement(root);
  const binding={project:{root,id:'draft',name:'draft'},ready:true,token:randomUUID()};
  stores.set(binding.token,binding);
  const windowId=randomUUID(),composition='LayeredScene';
  const original={manifest:JSON.parse(readFileSync(new URL('../starter/vidbricks-project.json',import.meta.url))),
    values:{...base.values,positions:{'cards:a:tile':[13,0]},layers:{LayeredScene:{components:{},edits:{'scene:title':{locked:true}}}}}};
  let doc=original,generation=1;
  const undo=[],commands=[];
  const poll=reply=>hub.poll(binding,{windowId,composition,dirty:true,reply});
  const request=async(method,params={})=>{
    poll();
    const task=hub.dispatch({method,project:'draft',windowId,...params},t.signal);
    const snap=poll();assert.equal(snap.type,'snapshot');
    poll({id:snap.id,...doc,generation,composition,selection:['cards:a:tile'],base:base.revision,frame:25,dirty:true,production:true});
    if(method==='apply'){
      const guarded=task.catch(e=>e);await tick();
      const command=poll();
      if(command.type==='apply'){
        assert.equal(command.generation,generation++);
        undo.push(doc);commands.push(command);
        doc={manifest:command.manifest??doc.manifest,values:command.values};
        poll({id:command.id,applied:true});
      }
      const result=await guarded;if(result instanceof Error)throw result;return result;
    }
    return task;
  };
  return {request,commands,doc:()=>doc,undo:()=>{generation++;doc=undo.pop();},touch:()=>generation++};
}

const selected='cards:a:tile',other='cards:b:tile';
const range={kind:'range',from:20,to:40,targets:[selected]};
const opacity=(value,id=selected)=>[{op:'layer',id,value:{opacity:value}}];

test('唯一窗口的点选信息无需转述工程名、窗口名或组件名',async t=>{
  const {request}=precisionEditor(t);
  const view=await request('selection',{project:undefined,windowId:undefined});
  assert.equal(view.frame,25);
  assert.equal(view.composition,'LayeredScene');
  assert.deepEqual(view.selection,[selected]);
  assert.deepEqual(view.scope,{kind:'selection',ids:[selected]});
  assert.equal(view.selectedLayers[0].id,selected);
  assert.ok(view.canvas.fps>0);
});

test('窗口精修在未保存草稿上连续试改，按同一候选取图，区间外与共享实例保持原样，一次应用与撤销',async t=>{
  const {request,commands,doc,undo,touch}=precisionEditor(t);
  const before=doc();
  const {revision,scope}=await request('layers',{selectedOnly:true});
  assert.deepEqual(scope,{kind:'selection',ids:[selected]});
  await assert.rejects(request('preview',{revision,scope,operations:[{op:'component',id:'Tile',value:{tint:'#ababab'}}]}),/范围外/);
  await assert.rejects(request('preview',{revision,operations:opacity(50,'scene:title')}),/已锁定/);
  await request('video_workspace',{action:'watch',frames:[25],maxEdge:360});
  const first=await request('preview',{revision,scope:range,operations:opacity(.95),changesOnly:true});
  const {content}=windowLayerReply(first);
  assert.equal(content.at(-1).type,'image');
  assert.equal(JSON.parse(content[0].text).observations,undefined);
  assert.deepEqual(first.watch.frames.map(f=>f.frame),[25]);
  await request('video_workspace',{action:'unwatch'});
  assert.match(first.warnings[0],/第 25 帧.*0\.95%/);
  assert.equal(first.rows.length,1);
  const follow={revision,candidate:first.candidate};
  await assert.rejects(request('preview',{...follow,scope:{kind:'all'},operations:opacity(20,other)}),/不能更换/);
  await assert.rejects(request('preview',{...follow,operations:opacity(20,other)}),/范围外/);
  const next=await request('preview',{...follow,operations:[{op:'move',id:selected,value:[12,0]}]});
  assert.equal(next.observations,undefined);
  assert.notEqual(next.candidate,first.candidate);
  await assert.rejects(request('layers',{candidate:first.candidate}),/已变化/);
  const active=await request('selection',{candidate:next.candidate});
  assert.equal(active.candidate,next.candidate);
  assert.equal(active.scope.from,20);
  assert.equal(active.frame,25);
  const view=await request('layers',{candidate:next.candidate,query:selected});
  assert.equal(view.rows[0].alpha,.0095);
  assert.equal(view.rows[0].family,'Tile');
  assert.equal(view.rows[0].local.opacity,.95);
  assert.deepEqual(view.rows[0].local.position,[25,0]);
  assert.equal(view.rows[0].pivot[0],first.rows[0].pivot[0]+12);
  const frames=[19,20,39,40];
  const prior=await request('video_frames',{frames,original:true});
  const changed=await request('video_frames',{frames,candidate:next.candidate});
  await assert.rejects(request('video_run',{candidate:first.candidate,language:'javascript',source:'return false'}),/已变化/);
  const run=await request('video_run',{candidate:next.candidate,language:'javascript',source:`
    const manifest=JSON.parse(await vb.readText('project/manifest.json'));
    const task=JSON.parse(await vb.readText('project/task.json'));
    if(manifest.compositions[0].regions.length!==2||task.scope.from!==20||task.selection[0]!=='cards:a:tile')
      throw Error('候选区间或选区未同步');
    return 'candidate-matched';
  `});
  assert(!run.isError,run.content[0].text);
  assert.match(run.content[0].text,/candidate-matched/);
  assert.equal((await request('video_check',{candidate:next.candidate,render:false})).details.revision,next.candidate);
  const snap=await request('video_workspace',{action:'capture',path:'work/precision.png',source:'draft',frame:20,candidate:next.candidate});
  assert(snap.content.find(b=>b.type==='image').data===changed.content[2].data);
  assert.deepEqual(frames.map((_,i)=>prior.content[i+1].data===changed.content[i+1].data),[true,false,false,true]);
  assert.notEqual(prior.details.revision,changed.details.revision);
  assert.equal(doc(),before);
  await assert.rejects(request('apply',{...follow}),/已变化/);
  assert.equal((await request('apply',{revision,candidate:next.candidate})).saved,false);
  assert.equal(commands.length,1);
  assert.deepEqual(doc().values.positions,before.values.positions);
  assert.equal(doc().manifest.compositions[0].regions.length,2);
  assert.equal((await request('layers',{query:other})).rows[0].alpha,1);
  assert.equal((await request('layers',{query:selected})).rows[0].alpha,.0095);
  undo();
  assert.equal(doc(),before);
  const fresh=await request('layers');
  const pending=await request('preview',{revision:fresh.revision,scope,operations:opacity(65)});
  touch();
  await assert.rejects(request('apply',{revision:fresh.revision,candidate:pending.candidate}),/已变化/);
  assert.equal(commands.length,1);
});

test('窗口精修支持按选区增加多轮独立自绘，复用前次源码并只应用一次',async t=>{
  const {request,commands}=precisionEditor(t);
  const {revision,scope}=await request('layers',{selectedOnly:true});
  const draw=(component,x,anchor)=>({
    layers:[{kind:'drawing',name:component,component,anchor,x,y:42,width:10,height:8}],
    components:[{name:component}],drawings:{'drawings/art.tsx':'export default {'+component+':()=> <div style={{width:30,height:30,background:"#ff5500"}}/>}'}
  });
  const first=await request('preview',{revision,scope,...draw('MarkOne',35,selected)});
  const next=await request('preview',{revision,candidate:first.candidate,...draw('MarkTwo',50,first.affected[0])});
  assert.equal(next.affected.length,2);
  const read=await request('video_pick',{source:'draft',frames:[25],candidate:next.candidate});
  assert.equal(read.content[1].type,'image');
  const last=await request('preview',{revision,candidate:next.candidate,operations:opacity(60,next.affected[1])});
  await request('apply',{revision,candidate:last.candidate});
  assert.equal(commands.length,1);
  assert.deepEqual(commands[0].drawing.map(d=>d.components[0].name),['MarkOne','MarkTwo']);
  assert.deepEqual(commands[0].manifest.agentComponents,['MarkOne','MarkTwo']);
});

test('刷新只保留当前编辑页，取消旧请求并忽略迟到的轮询',async()=>{
  const binding={project:{id:'film'},ready:true,token:randomUUID()};
  const hub=createHub(new Map([[binding.token,binding]]));
  const poll=(windowId,editorEpoch)=>hub.poll(binding,{windowId,editorEpoch,composition:'Film'});
  const old=randomUUID(),current=randomUUID();
  poll(old,1);
  const pending=assert.rejects(hub.dispatch({method:'selection'}),/已刷新/);
  assert.equal(poll(old,1).type,'snapshot');
  poll(current,2);
  await pending;
  assert.deepEqual(poll(old,1),{});
  assert.deepEqual(poll(old,2),{});
  const [project]=await hub.dispatch({method:'projects'});
  assert.deepEqual(project.windows.map(w=>w.windowId),[current]);
});
