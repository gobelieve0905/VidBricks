import {analysisCache} from './analysis-cache.mjs';
import {listMedia} from './media-library.mjs';
import {validateResources} from '../src/resources.mjs';

export async function analyzeAssets(ctx,body,ask){
  const {items,model}=body;
  if(!Array.isArray(items)||!items.length)throw Error('请选择素材');
  if(items.length>12){
    const combined=[];
    for(let i=0;i<items.length;i+=12){
      ctx.signal?.throwIfAborted();
      const batch=await analyzeAssets(ctx,{...body,items:items.slice(i,i+12)},ask);
      combined.push(...batch.items);
    }
    return {items:combined};
  }
  const files=new Map(listMedia(ctx.directory,ctx.state.job.manifest).map(f=>[f.path,f]));
  const assets=items.map((item,index)=>{
    const file=files.get(item.path);
    if(!file)throw Error('素材已失效，请重新选择');
    const row={index,name:file.name,kind:file.kind,usage:item.usage,duration:item.duration,
      width:item.width,height:item.height,levels:item.levels};
    if(item.image){
      if(file.kind==='audio'||typeof item.image!=='string'||item.image.length>380000||
        !/^\/9j\/[A-Za-z0-9+/]+=*$/.test(item.image))throw Error('预览图无效');
    }
    return row;
  });
  const instructions=[
    '按 index 逐项描述素材。image 是从 1 开始的附件序号，视频附件为三帧拼图。音频只提供时长和振幅包络，不能推断台词或声源。',
    '结合图像内容、文件名、类型、时长和引用图层用途，生成简洁名称、虚拟文件夹、用途、搜索标签。不确定时用保守的类型名称，勿编造品牌。使用'+(body.language==='en'?'英文':'简体中文')+'。',
    '返回 {"items":[{"index":0,"name":"名称","folder":"类别/子类","usage":"用途","tags":["标签"]}]}。每项 1–6 个不同标签。禁止绝对路径、空目录和特殊字符。'
  ].join('\n');
  const agent=body.agent||ctx.agent;
  // Two original app sessions can use different agents behind the same
  // handoff. Reuse results only for an identified installation.
  const config=agent&&agent!=='external'&&body.agentIdentity
    ?{kind:'assets',agent,identity:body.agentIdentity,model,thinking:ctx.thinking,instructions}:null;
  function validate(path,proposed){
    if(!proposed?.name||!proposed.folder||!proposed.usage||!Array.isArray(proposed.tags)||!proposed.tags.length||proposed.tags.length>6)
      throw Error('缺少有效的名称、分类、用途或标签');
    const {name,folder,usage,tags}=proposed;
    const meta={name,folder,usage,tags};
    validateResources({version:1,assets:{[path]:meta}});
    return {path,meta};
  }
  const results=[],pending=[],images=[],imageIds=new Map();
  for(const [index,item] of items.entries()){
    const cache=config&&await analysisCache(ctx.directory,ctx.state.job.manifest,[item],config,ctx.signal);
    const hit=cache?.read(answer=>validate(item.path,answer.items.find(row=>row.index===0)));
    if(hit){results[index]=hit;continue;}
    const row={...assets[index],index:pending.length};
    if(item.image){
      if(!imageIds.has(item.image))imageIds.set(item.image,images.push({type:'image',mimeType:'image/jpeg',data:item.image}));
      row.image=imageIds.get(item.image);
    }
    pending.push({cache,index,row});
  }
  if(pending.length){
    const known=results.filter(Boolean).map(({meta})=>({name:meta.name,folder:meta.folder,tags:meta.tags}));
    const prompt=known.length?instructions+'\nknown 是已分析的同批命名与分类参考，不代表看过对应画面，仅返回 assets 的结果。':instructions;
    const fresh=await ask({...ctx,model,images},prompt,{assets:pending.map(p=>p.row),...(known.length?{known}:{})},answer=>{
      if(!Array.isArray(answer?.items)||answer.items.length!==pending.length)throw Error('逐项返回完整描述');
      return pending.map(({index},i)=>validate(items[index].path,answer.items.find(r=>r.index===i)));
    });
    pending.forEach(({index,cache},i)=>{
      results[index]=fresh[i];
      cache?.write({items:[{index:0,...fresh[i].meta}]});
    });
  }
  return {items:results};
}
