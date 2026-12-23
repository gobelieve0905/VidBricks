import {extractRotation,rotationEffect,sampleSteps,onlyRotation,motionSamples} from './creation-motion.mjs';
import {expandSeries} from './creation-series.mjs';
import {frameIssue} from './creation-diagnostics.mjs';
import {formula} from './creation-formula.mjs';
import {limits,validateLayers} from '../src/layers.mjs';
import {layerFor} from './src/insert.mjs';

const defaults={x:0,y:0,scale:100,opacity:100,ease:'smooth'};
export function expand(row,scene,files,i,rows){
  const {width:w,height:h,timing:{duration}}=scene,env={w,h,i,rows,pi:Math.PI,t:0,f:0,fps:scene.fps,time:0};
  const num=(n,field)=>formula(n,id,field,env.f)(env);
  const token=s=>s?.replaceAll('{i}',String(i));
  const {kind,keys}=row,id=token(row.id),name=token(row.name)??id;
  if(!id||!name)throw Error('每层需独立 id 和名称');
  const from=num(row.from??0,'from'),to=num(row.to??duration,'to');
  if(!Number.isInteger(from)||!Number.isInteger(to)||from<0||to>duration||from>=to)
    throw Object.assign(Error(id+' 图层起止帧越界，from='+from+'，to='+to+'，要求 0 ≤ from < to ≤ '+duration+'（不含结束帧）'),{
      issue:{code:'TRACK_TIMING',object:id,field:'from/to',actual:[from,to],allowed:[0,duration],unit:'frame',
        reason:'图层区间越界',fix:'起止帧使用绝对整数帧，左闭右开'}
    });
  env.f=from;
  const pivot=(row.pivot??[w/2,h/2]).map((v,k)=>num(v,'pivot.'+k));
  const component=kind==='group'?'Group':row.component;
  if(row.paths!==undefined&&(!Array.isArray(row.paths)||!row.paths.length||row.paths.some(p=>typeof p!=='string')))
    throw Error(id+' 的 paths 应为非空素材路径数组');
  if(row.paths&&row.path!=null)throw Error(id+' 请只使用 path 或 paths 中的一种');
  if(component&&(row.path!=null||row.paths))
    throw Error(id+' 的 path/paths 只适用于原生素材层，请改用 kind:image、video 或 audio，组件使用 content.asset');
  const slot=row.content?.asset;
  if(!component&&slot&&row.path!=null&&row.path!==slot.default)
    throw Error(id+' 的 path 与 content.asset.default 不一致');
  const source=row.paths?row.paths[i%row.paths.length]:row.path??(!component&&kind===slot?.kind?slot?.default:undefined);
  if(!component&&['image','video','audio'].includes(kind)&&!source)
    throw Error(id+' 缺少 '+kind+' 素材路径。请用 video_task 的 assets 查询 path 或提供匹配的 content.asset');
  const file=files.get(token(source));
  const layer=component?{id,name,component,pivot,from,to,...(component==='Group'?{group:true}:{}),
    ...(row.audio||['Music','AgentSfx'].includes(component)?{audio:true}:{scalable:true})}:
    layerFor(scene,{id,name,kind,pivot,frame:from,to,file,text:token(row.text)});
  if(row.blendMode!==undefined&&row.blendMode!=='normal'){
    if(layer.audio||layer.group)throw Error('混合模式应设置在画面子层 '+id);
    layer.blendMode=row.blendMode;
  }
  if(row.paths){
    if(!layer.content?.asset)throw Error(id+' 的 paths 仅适用于原生素材层');
    // Keep siblings available in the inspector without changing any other instance.
    layer.content.asset.options=[...new Set(row.paths.map(token))].map(path=>{
      const option=files.get(path);
      if(option?.kind!==kind)throw Error(id+' 素材类型不符或未选中 '+path);
      return {name:option.name||path.split('/').pop(),path};
    });
  }
  if(row.size){
    const size=row.size.map((v,k)=>num(v,'size.'+k));
    // In the saved format a sized Group paints its own surface. A structural
    // group in scene.json only describes layout, unless a fill was requested.
    // Preserve explicit component instances, including reopened projects.
    if(kind==='group'&&row.component==null&&row.props?.tint===undefined){
      if(size.length!==2||!size.every(v=>Number.isFinite(v)&&v>0))throw Error('图层 size 无效 '+id);
    }else layer.size=size;
  }
  for(const k of ['parentId','editGroup','family','link','anchor','sync','role'])if(row[k]!=null)layer[k]=token(row[k]);
  for(const k of ['props','content','animation','related','typography','timeMode','ranges','options','font','batch'])
    if(row[k]!=null){
      const value=structuredClone(row[k]);
      layer[k]=layer[k]&&['props','content'].includes(k)?{...layer[k],...value}:value;
    }
  if(kind==='text'){
    const text=layer.content.text;
    if(row.color)layer.content.color=row.color;
    const [width,height]=layer.size;
    const fontSize=row.fontSize??Math.max(4,Math.floor(Math.min(height*.76,width/Math.max(1,[...text].length),1024)));
    const style={fontSize};
    if(row.fontWeight!=null)style.fontWeight=row.fontWeight;
    if(row.textAlign!=null||row.align!=null)style.textAlign=row.textAlign??row.align;
    layer.typography??={basis:text,style,runs:[]};
  }
  if(layer.content?.asset){
    const {options,kind,default:source}=layer.content.asset;
    if(!kind||files.get(source)?.kind!==kind||!Array.isArray(options)||!options.some(opt=>opt?.path===source)||
      options.some(opt=>files.get(opt?.path)?.kind!==kind))
      throw Error(id+' 使用了未选中的素材 '+source);
  }
  if(row.volume!==undefined){
    if(!layer.audio&&layer.component!=='Video')throw Error(id+' volume 只用于音视频');
    if(layer.audio&&row.opacity!==undefined||row.props?.volume!==undefined)throw Error(id+' 音量重复定义');
    if(!layer.audio)layer.props={...layer.props,volume:row.volume};
  }
  const opacity=layer.audio?row.volume??row.opacity:row.opacity;
  if(opacity!==undefined){
    if(!Number.isFinite(opacity)||opacity<0||opacity>100){
      const field=layer.audio&&row.volume!==undefined?'volume':'opacity';
      throw Object.assign(Error(id+' '+field+' = '+opacity+'，不透明度或音量需在 0–100%'),{
        issue:{code:'TRACK_RANGE',object:id,field,actual:opacity,allowed:[0,100],unit:'%',reason:'超出百分比范围',fix:'请按百分比填写'}
      });
    }
    if(row.motion?.opacity!==undefined)throw Error(id+' 请只定义一个透明度或音量通道');
    layer.opacity=opacity;
  }
  // A per-key value overrides the layer default. In particular an initial
  // zero is a valid starting opacity, not a mask on the entire animation.
  const initial={...defaults,opacity:opacity??100};
  const pose=['x','y','scale','scaleX','scaleY'].filter(k=>row[k]!==undefined);
  for(const k of pose){
    if(layer.audio)throw Error(id+' 音频不支持画面参数 '+k);
    if(row.motion?.[k]!==undefined)throw Error(id+' 重复定义 '+k);
    initial[k]=num(row[k],k);
    const [min,max]=limits[k],unit=k==='x'||k==='y'?'px':'%';
    if(initial[k]<min||initial[k]>max)
      throw Object.assign(Error(id+' '+k+' = '+initial[k]+'，允许 '+min+' 至 '+max+unit),{
        issue:{code:'TRACK_RANGE',object:id,field:k,actual:initial[k],allowed:[min,max],unit,reason:'超出图层参数范围',fix:'按指定单位填写'}
      });
  }
  if(keys!==undefined&&!Array.isArray(keys))throw Error(id+' keys 需要关键帧数组');
  if(!keys?.length&&pose.length)layer.keys=[{...initial,f:from}];
  if(keys?.length)layer.keys=keys.map(key=>({...initial,...key}));
  if(row.motion!==undefined){
    const m=row.motion;
    if(!m||typeof m!=='object'||Array.isArray(m))throw Error(id+' motion 需要运动通道对象');
    const invalid=Object.keys(m).filter(k=>!['x','y','scale','scaleX','scaleY','opacity','rotate','rotation','steps'].includes(k));
    if(invalid.length)throw Error(id+' 未接入的运动通道 '+invalid.join('、')+'，请用 x/y/scale/scaleX/scaleY/opacity/rotate 或自绘组件参数');
    if(m.rotation!==undefined){
      if(m.rotate!==undefined)throw Error(id+' 重复定义旋转');
      const {rotation,...rest}=m;
      row={...row,motion:{...rest,rotate:rotation}};
    }
    if(layer.audio&&['x','y','scale','scaleX','scaleY'].some(k=>m[k]!==undefined))throw Error(id+' 音轨 motion 只支持 opacity 音量');
  }
  const angle=row.rotation??row.rotate;
  if(angle!==undefined){
    if(row.rotation!==undefined&&row.rotate!==undefined||row.motion?.rotate!==undefined)throw Error(id+' 请只定义一个旋转通道');
    row={...row,motion:{...row.motion,rotate:angle}};
  }
  const motion=Array.isArray(row.motion?.x)||Array.isArray(row.motion?.y)
    ?expandSeries({objects:[{...row,from,to}]}).objects[0].motion:row.motion;
  if(motion){
    if(keys?.length&&!onlyRotation(motion))throw Error(id+' 请只用 keys 或 motion 中的一种');
    const single=to-from===1;
    const steps=single?1:sampleSteps(motion,to-from);
    if(!steps)throw Error(id+' 运动采样需正整数步，至少 2 帧');
    const fields=['x','y','scale','opacity',...['scaleX','scaleY'].filter(k=>initial[k]!==undefined||motion[k]!==undefined)];
    const samples=motionSamples(motion,env,from,to,steps,id);
    if(motion.rotate!==undefined){
      if(layer.audio)throw Error(id+' 旋转只适用于画面层或组');
      layer.effects=[rotationEffect(layer,motion,samples,scene.fps)];
    }
    if(!layer.effects||fields.some(k=>motion[k]!==undefined)){
      const channels=fields.map(k=>[k,formula(motion[k]??initial[k],id,'motion.'+k,from)]);
      layer.keys=(single?samples.slice(0,1):samples).map(sample=>{
        return {f:sample.f,ease:'linear',...Object.fromEntries(channels.map(([k,fn])=>[k,fn(sample)]))};
      });
    }
  }
  for(let index=0;index<(layer.keys?.length??0);index++){
    const issue=frameIssue(id,layer.keys,index,from,to);
    if(issue)throw Object.assign(Error('图层参数无效 '+id+' '+issue.field+' '+issue.reason+'。'+issue.fix),{issue});
  }
  if(keys?.some(k=>k?.rotate!==undefined||k?.rotation!==undefined)){
    if(row.motion?.rotate!==undefined)throw Error(id+' 请只定义一个旋转通道');
    extractRotation(layer,scene.fps);
  }
  if(layer.keys||layer.typography)validateLayers({[scene.id]:{components:{},edits:{[id]:{
    ...(layer.keys?{keys:layer.keys}:{}),...(layer.typography?{typography:layer.typography}:{})}}}});
  return layer;
}
