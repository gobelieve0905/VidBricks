import {analysisCache} from './analysis-cache.mjs';
import {listMedia} from './media-library.mjs';
import {validateResources} from '../src/resources.mjs';

export async function analyzeAssets(ctx,body,ask){
  const {items,model}=body;
  if(!Array.isArray(items)||!items.length||items.length>12)throw Error('每次请选择 1–12 项素材');
  const files=new Map(listMedia(ctx.directory,ctx.state.job.manifest).map(f=>[f.path,f]));
  const images=[];
  const assets=items.map((item,index)=>{
    const file=files.get(item.path);
    if(!file)throw Error('素材已失效，请重新选择');
    const row={index,name:file.name,kind:file.kind,usage:item.usage,duration:item.duration,
      width:item.width,height:item.height,levels:item.levels};
    if(item.image){
      if(file.kind==='audio'||typeof item.image!=='string'||item.image.length>380000||
        !/^\/9j\/[A-Za-z0-9+/]+=*$/.test(item.image))throw Error('预览图无效');
      row.image=images.push({type:'image',mimeType:'image/jpeg',data:item.image});
    }
    return row;
  });
  const instructions=[
    '按 index 逐项描述素材。image 是从 1 开始的附件序号，视频附件为三帧拼图。音频只提供时长和振幅包络，不能推断台词或声源。',
    '结合图像内容、文件名、类型、时长和引用图层用途，生成简洁名称、虚拟文件夹、用途、搜索标签。不确定时用保守的类型名称，勿编造品牌。使用'+(body.language==='en'?'英文':'简体中文')+'。',
    '返回 {"items":[{"index":0,"name":"名称","folder":"类别/子类","usage":"用途","tags":["标签"]}]}。每项 1–6 个不同标签。禁止绝对路径、空目录和特殊字符。'
  ].join('\n');
  const cache=await analysisCache(ctx.directory,ctx.state.job.manifest,items,
    {kind:'assets',model,thinking:ctx.thinking,instructions},ctx.signal);
  const validate=answer=>{
    if(answer?.items?.length!==items.length||!Array.isArray(answer.items))throw Error('逐项返回完整描述');
    const results=items.map(({path},index)=>{
      const proposed=answer.items.find(r=>r.index===index);
      if(!proposed?.name||!proposed.folder||!proposed.usage||!Array.isArray(proposed.tags)||!proposed.tags.length||proposed.tags.length>6)throw Error('缺少有效的名称、分类、用途或标签');
      const {name,folder,usage,tags}=proposed;
      const meta={name,folder,usage,tags};
      validateResources({version:1,assets:{[path]:meta}});
      return {path,meta};
    });
    return {items:results};
  };
  const cached=cache.read(validate);
  if(cached)return cached;
  const result=await ask({...ctx,model,images},instructions,{assets},validate);
  cache.write({items:result.items.map(({meta},index)=>({index,...meta}))});
  return result;
}
