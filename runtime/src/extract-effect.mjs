import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {sourceText} from '../../src/files.mjs';
import {templates,checkEffect} from './effects.mjs';
import {layerGraph} from '../../src/layers.mjs';
import {stagedArt} from '../generated-art.mjs';

export async function extractEffect(ctx,body,scene,ask){
    const {directory}=ctx,{doc,prompt,model}=body;
    const node=layerGraph(scene,doc.values).nodes.get(body.target);
    if(!node||node.removed||node.audio||typeof prompt!=='string'||prompt.length>2000)throw Error('请选择一个画面图层');
    const files={},pending=stagedArt(directory,doc.manifest);
    let left=60000;
    function collect(name){
      if(!name||!name.startsWith('src/')||left<=0||Object.hasOwn(files,name)||Object.keys(files).length>=15)return;
      const source=pending?.get(name)??sourceText(directory,name);
      if(!source)return;
      files[name]=source.slice(0,left);left-=files[name].length;
      for(const [,ref] of source.matchAll(/(?:from|import)\s*['"](\.[^'"]+)['"]/g)){
        const base=path.posix.join(path.posix.dirname(name),ref);
        if(!base.startsWith('src/'))continue;
        for(const ext of ['','.tsx','.ts','.jsx','.js','.mjs']){
          if(!/\.[jt]sx?$|\.mjs$/.test(base+ext))continue;
          collect(base+ext);if(files[base+ext])break;
        }
      }
    }
    if(doc.manifest.components?.some(c=>c.name===node.component))collect(doc.manifest.art);
    return ask({...ctx,model},'提取指定视觉效果，保留原算法常量与节奏。返回 JSON {name,duration,loop,strength,color,program}，duration 单位秒，color 为 #RRGGBB。program 为输出表达式对象，允许 x,y 像素、scaleX,scaleY 倍率、rotate 度、opacity 0-1、glow,blur 像素。表达式为数字、变量 p(进度),t(秒),width,height,strength,cycles,squash,pi 或前缀数组，二元 add,sub,mul,div,min,max,pow，一元 sin,cos,exp,abs,sqrt。禁止 JS。无法独立提取返回 {reason}。', {prompt,files,fps:scene.fps,component:node.component,props:node.props,keys:node.keys,effects:node.effects,animation:node.animation},answer=>{
      if(answer.reason)throw Error(String(answer.reason).slice(0,300));
      const {name,duration,loop=false,color='#ffcf47',program,strength=1}=answer;
      return checkEffect({...templates[0],id:randomUUID(),type:'program',name,duration,loop,color,program,strength});
    });
  }
