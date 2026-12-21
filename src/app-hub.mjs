import {randomUUID} from 'node:crypto';
import {readRefinement} from './refine-store.mjs';
import {layerRequest} from './layer-api.mjs';

// One mailbox per editor, never choose a target from focus or window order.
export function createHub(studios){
  const windows=new Map();
  const fresh=()=>[...windows.values()].filter(w=>Date.now()-w.last<8000&&studios.get(w.binding.token)===w.binding);
  function poll(binding,body){
    const {windowId,composition,reply}=body;
    if(!/^[a-f0-9-]{36}$/.test(windowId)||typeof composition!=='string')throw Error('无效编辑窗口');
    const key=binding.token+windowId;
    for(const [k,w] of windows)if(!w.pending&&!w.running&&Date.now()-w.last>120000)windows.delete(k);
    const w=windows.get(key)??{binding,windowId};
    windows.set(key,w);Object.assign(w,{last:Date.now(),composition,dirty:!!body.dirty});
    const p=w.pending;
    if(!p)return {};
    if(reply?.id===p.id){
      if(reply.error)p.reject(Error(reply.error));else p.resolve(reply);
      return {};
    }
    if(p.delivered)return {};
    p.delivered=true;
    return {id:p.id,...p.message};
  }
  function rpc(w,message){
    if(w.pending)throw Error('窗口正在处理另一项请求，请重新读取');
    return new Promise((resolve,reject)=>{
      const done=fn=>v=>{clearTimeout(timer);delete w.pending;fn(v)};
      const timer=setTimeout(()=>done(reject)(Error('窗口未确认，请重新读取状态后再操作')),message.drawing?90000:6500);
      w.pending={id:randomUUID(),message,resolve:done(resolve),reject:done(reject)};
    });
  }
  async function dispatch(req,signal){
    const open=fresh();
    const projects=[...new Map([...studios.values()].filter(b=>b.ready).map(b=>[b.project.id,b.project])).values()];
    if(req.method==='projects')return projects.map(({id,name})=>({id,name,windows:open.filter(w=>w.binding.project.id===id).map(({windowId,composition,dirty})=>({windowId,composition,dirty}))}));
    const project=projects.find(p=>p.id===req.project);
    if(!project)throw Error('指定工程未在 VidBricks 中打开');
    const candidates=open.filter(w=>w.binding.project.id===project.id).filter(w=>!req.windowId||w.windowId===req.windowId);
    if(candidates.length!==1)throw Error('请列出工程并指定在线编辑窗口 windowId');
    const w=candidates[0];
    const snap=await rpc(w,{type:'snapshot',includeArt:req.method.startsWith('video_')});
    if(snap.composition!==w.composition||req.composition&&req.composition!==snap.composition)throw Error('合成已切换');
    const root=project.root;
    if(readRefinement(root)?.revision!==snap.base)throw Error('磁盘已变化，请在 VidBricks 确认草稿后重新载入');
    if(req.method.startsWith('video_')){
      const {liveProduction}=await import('./live-production.mjs');
      if(w.running)throw Error('请等待上次窗口请求完成');
      w.running=true;
      try{return await liveProduction(root,w,snap,req,message=>rpc(w,message),signal);}
      finally{delete w.running;}
    }
    const context={selection:snap.selection,values:snap.values,manifest:snap.manifest,stamp:[project.id,w.windowId,snap.base,snap.generation,snap.version,snap.choice]};
    const query={...req,composition:snap.composition,frame:req.frame??snap.frame,apply:req.method==='apply'};
    if(!['layers','preview','apply'].includes(req.method))throw Error('未知应用操作');
    if(req.method==='layers'){delete query.action;delete query.operations}
    else if(!req.action&&!req.operations)throw Error('缺少修改指令');
    const result=layerRequest(root,query,undefined,context);
    const signature=JSON.stringify([query.revision,query.composition,query.frame,query.operations,query.action,
      query.ids,query.target,query.inheritTime]);
    if (req.method==='preview') w.proposal=signature;
    if(!query.apply)return {...result,project:project.id,windowId:w.windowId,dirty:snap.dirty,selection:snap.selection};
    if (signature!==w.proposal) throw Error('提议已变化，请重新预览相同的操作');
    delete w.proposal;
    const ack=await rpc(w,{type:'apply',generation:snap.generation,composition:snap.composition,base:snap.base,values:result.values});
    return {applied:ack.applied,project:project.id,windowId:w.windowId,saved:false};
  }
  return {poll,dispatch};
}
