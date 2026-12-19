import {maxFrames} from './creation-limits.mjs';
import {drawStars,verifyMembers} from './decoration.mjs';
import {validateDetail,detailValue,vapor} from './effect-detail.mjs';
import {evaluateProgram,validateProgram} from './effect-source.mjs';
import {effectSegment,editLayers,layerGraph} from '../../src/layers.mjs';

// Portable programs are data, never executable browser scripts. Times are seconds.
const wave=['sin',['mul',['mul',['mul',2,'pi'],'cycles'],'p']];
const bounce=['mul',['mul','strength',wave],['pow',['sub',1,'p'],2]];
const axis=op=>['add',['min',1,['mul','p',6]],['mul',bounce,[op,.32,'squash']]];
const programs={
  bounce:{scaleX:axis('add'),scaleY:axis('sub')},
  glow:{glow:['mul',['mul',['min','width','height'],.12],['mul','strength',['add',.85,['mul',.15,wave]]]]},
  shake:{x:['mul',['mul','width',.1],['mul',['mul',wave,['sub',1,'p']],'strength']]},
  pulse:Object.fromEntries(['scaleX','scaleY'].map(k=>[k,['add',1,['mul',['mul','strength',.08],['sub',1,['cos',['mul',2,['mul','pi','p']]]]]]]))
};
export const templates=[
  ['bounce','Q 弹入场',.48],['glow','边缘光晕',1.5],['shine','斜向扫光',.8],
  ['burst','星星爆炸',.7],['shake','左右震动',.35],['pulse','呼吸缩放',1.6],['steam','上升蒸汽',2.4]
].map(([type,name,duration])=>({type,name,id:'vb-'+type,version:'1.0.0',duration,delay:0,
  strength:1,color:'#ffcf47',count:16,seed:17,loop:['glow','pulse','steam'].includes(type),squash:.25,cycles:2,...(programs[type]?{program:programs[type]}:{})}));
const finite=(v,a,b)=>Number.isFinite(v)&&v>=a&&v<=b;
export function checkEffect(f){
  if(!f||typeof f!=='object')throw Error('缺少可用的效果定义');
  for(const [key,min,max] of [['duration',.001,86400],['delay',-86400,86400],['strength',0,10],['count',1,['stars','burst'].includes(f.type)?500:128],['seed',0,1e9],['cycles',1,30],['squash',0,1]]){
    if(!finite(f[key],min,max))throw Error(sharedFields[key]+'应在 '+min+' 至 '+max+' 之间');
  }
  if(typeof f.loop!=='boolean'||typeof f.color!=='string'||!Number.isInteger(f.count)||!Number.isInteger(f.seed)||typeof f.name!=='string'||!f.name.trim()||f.name.length>160||typeof f.id!=='string'||!/^[\w-]{1,100}$/.test(f.id)||
    !/^#[\da-f]{6}$/i.test(f.color))
    throw Error('效果参数无效');
  if(f.shared!==undefined&&(!f.shared||typeof f.shared!=='object'||Array.isArray(f.shared)||
    Object.entries(f.shared).some(([k,v])=>!declaredField(f,k)||typeof v!=='string'||!/^[0-9a-f-]{36}$/.test(v))))throw Error('效果共享参数记录损坏，请重新导入');
  verifyMembers(f);
  validateDetail(f);
  if(f.type!=='stars'&&f.type!=='glow-detail'&&f.type!=='program'&&f.type!=='keys'&&!templates.some(t=>t.type===f.type))throw Error('此版本不支持该效果');
  if(f.orbit!==undefined&&(f.orbit!==true||f.type!=='keys'||f.program!==undefined||!Array.isArray(f.keys)||
    f.keys[0]?.rotate===undefined||f.keys.some(k=>!k||k.x||k.y||k.scale||k.opacity)))throw Error('组旋转需要独立角度轨道');
  if(f.program!==undefined||f.type==='program')validateProgram(f.program);
  else if(f.type==='keys'){
    if(!Array.isArray(f.keys)||f.keys.length<2||f.keys.length>(f.keys[0]?.rotate!==undefined?maxFrames:4096)||f.keys[0].t!==0||f.keys.at(-1).t!==1)throw Error('关键帧数量无效');
    f.keys.forEach((k,i)=>{
      if((f.keys[0].rotate!==undefined?!finite(k.rotate,-1e6,1e6):k.rotate!==undefined)||!finite(k.t,0,1)||(i&&k.t<=f.keys[i-1].t)||!['x','y','scale','opacity'].every(p=>finite(k[p],-1e6,1e6))||
        !(Array.isArray(k.ease)?k.ease.length===4&&k.ease.every(n=>finite(n,0,1)):['hold','linear','smooth','in','out'].includes(k.ease)))throw Error('关键帧无效');
    });
    if(f.samples!==undefined){
      if(!Array.isArray(f.samples)||f.samples.length!==3||f.samples.some((test,i)=>{
        const k=f.keys[[0,Math.floor(f.keys.length/2),f.keys.length-1][i]];
        return !Array.isArray(test)||test.length!==5||[k.t,k.x,k.y,k.scale,k.opacity].some((v,j)=>v!==test[j]);
      }))throw Error('动作基准采样与关键帧不一致，请重新提取');
    }
  }
  return f;
}
export function actionVersion(effect){
  const version=effect.version??'1.0.0';
  if(effect.type!=='keys'||!/^\d{1,5}\.\d{1,5}\.\d{1,5}$/.test(version)||version.endsWith('.99999'))throw Error('动作版本无效，请核对版本号');
  const next=version.replace(/\d+$/,n=>String(Number(n)+1));
  return checkEffect({...independentEffect(effect),version:next,id:crypto.randomUUID()});
}
export function extractKeys(keys,fps,name){
  if(!keys||keys.length<2)throw Error('请选中至少有两个关键帧的图层');
  const a=keys[0],span=keys.at(-1).f-a.f;
  const curve=keys.map(k=>({...k,t:(k.f-a.f)/span,x:k.x-a.x,y:k.y-a.y,scale:k.scale-a.scale,opacity:k.opacity-a.opacity}));
  const samples=[curve[0],curve[Math.floor(curve.length/2)],curve.at(-1)].map(k=>[k.t,k.x,k.y,k.scale,k.opacity]);
  return checkEffect({...templates[0],program:undefined,type:'keys',id:crypto.randomUUID(),name,duration:span/fps,keys:curve,samples});
}
export function sampleEffects(stack,time,width,height,observe){
  const transforms=[],filters=[],overlays=[];
  let opacity=1,keyAngle=0;
  for(const f of stack??[]){
    if(f.disabled||time<f.delay)continue;
    const elapsed=(time-f.delay)/f.duration;
    if(!f.loop&&elapsed>1&&f.type!=='keys')continue;
    const p=f.loop?elapsed%1:Math.min(1,elapsed),s=f.strength,c=f.color;
    const wave=Math.sin(2*Math.PI*p*f.cycles),fade=1-p;
    const gain=detailValue(f,time-(f.origin??0))/100;
    switch(f.program?'program':f.type){
      case 'program':{
        const v=evaluateProgram(f.program,{p,t:p*f.duration,width,height,strength:s,cycles:f.cycles,squash:f.squash,pi:Math.PI});
        if(f.type==='glow-detail')v.glow*=gain;
        if(observe&&[v.x,v.y,v.rotate,v.sx-1,v.sy-1,v.opacity-1,v.glow,v.blur].some(n=>Math.abs(n)>1e-7))observe();
        transforms.push('translate('+v.x+'px,'+v.y+'px) rotate('+v.rotate+'deg) scale('+v.sx+','+v.sy+')');
        opacity*=v.opacity;
        if(v.glow)filters.push('drop-shadow(0 0 '+v.glow+'px '+c+')');
        if(v.blur)filters.push('blur('+v.blur+'px)');
        break;
      }
      case 'bounce':{
        const bounce=s*wave*fade*fade;
        const size=Math.min(1,p*6)+bounce*.32;
        if(Math.abs(size-1)>1e-7||Math.abs(bounce*f.squash)>1e-7)observe?.();
        transforms.push('scale('+(size+bounce*f.squash)+','+(size-bounce*f.squash)+')');break;
      }
      case 'pulse':if(Math.abs(s*(1-Math.cos(p*2*Math.PI)))>1e-7)observe?.();transforms.push('scale('+(1+s*.08*(1-Math.cos(p*2*Math.PI)))+')');break;
      case 'shake':if(Math.abs(wave*fade*s)>1e-7)observe?.();transforms.push('translateX('+wave*fade*s*10+'%)');break;
      case 'steam':{
        const parts=vapor(f,p,gain);
        if(parts.some(n=>n.opacity>0))observe?.();
        overlays.push(...parts);break;
      }
      case 'glow-detail':
      case 'glow':if(Math.abs(s*gain)>1e-7)observe?.();filters.push('drop-shadow(0 0 '+Math.min(width,height)*.12*s*gain*(.85+.15*wave)+'px '+c+')');break;
      case 'shine':if(Math.abs(s*Math.sin(Math.PI*p))>1e-7)observe?.();overlays.push({inset:0,background:'linear-gradient(110deg,transparent '+(140*p-40)+'%,'+c+' '+(140*p-20)+'%,transparent '+140*p+'%)',mixBlendMode:'screen',opacity:Math.min(1,s*.7)*Math.sin(Math.PI*p)});break;
      case 'stars':
      case 'burst':
        if(Math.abs(fade)>1e-7)observe?.();
        drawStars(f,p,time-(f.origin??0),overlays);
        break;
      case 'keys':{
        const [a,b,u]=effectSegment(f.keys,p);
        const v=k=>s*(a[k]+(b[k]-a[k])*u);
        if(observe&&['x','y','scale','opacity'].some(k=>Math.abs(v(k))>1e-7))observe();
        transforms.push('translate('+v('x')+'px,'+v('y')+'px) scale('+Math.max(0,1+v('scale')/100)+')');
        if(a.rotate!==undefined){
          const angle=v('rotate');
          keyAngle+=angle;
          if(Math.abs(angle)>1e-7)observe?.();
          transforms.push('rotate('+angle+'deg)');
        }
        opacity*=Math.max(0,1+v('opacity')/100);break;
      }
    }
  }
  return {transform:transforms.join(' '),filter:filters.join(' '),opacity,overlays,...(keyAngle?{keyAngle}:{})};
}
export function patchStack(doc,id,targets,edit){
  const scene=doc.manifest.compositions.find(t=>t.id===id);
  const graph=layerGraph(scene,doc.values);
  const changes=Object.fromEntries(targets.map((target,i)=>{
    const row=graph.nodes.get(target);
    if(!row||row.disabled||row.removed||row.audio)throw Error('请选择未锁定的画面图层');
    const next=edit(structuredClone(row.effects??[]),i);
    if(next.length>32)throw Error('每层最多 32 个效果');
    return [target,{effects:next.map(checkEffect)}];
  }));
  return {...doc,values:editLayers(scene,doc.values,changes)};
}

export const sharedFields={duration:'时长',delay:'延迟',strength:'强度',loop:'循环',color:'颜色',cycles:'振荡次数',squash:'挤压',count:'粒子数',seed:'随机种子'};
// Preserve old shared metadata on import, even if its expression no longer
// uses that input. Only offer fields consumed by the current implementation.
export function supportsField(f,key){
  if(!f.program)return declaredField(f,key);
  if(['delay','duration','loop'].includes(key))return true;
  // An input can occur in the syntax tree without ever affecting its output.
  // Eliminate only identities that hold for every time and viewport.
  function zero(v){
    if(!Array.isArray(v))return v===0;
    const [op,a,b]=v;
    return (op==='mul'||op==='div')&&(zero(a)||zero(b))||
      op==='sub'&&JSON.stringify(a)===JSON.stringify(b)||
      ['abs','sqrt','sin'].includes(op)&&zero(a);
  }
  if(key==='color')return f.program.glow!==undefined&&!zero(f.program.glow);
  if(!['strength','squash','cycles'].includes(key))return false;
  const reads=v=>Array.isArray(v)?!zero(v)&&!(v[0]==='pow'&&zero(v[2]))&&v.slice(1).some(reads):v===key;
  return Object.values(f.program).some(reads);
}
function declaredField(f,key){
  if(!Object.hasOwn(sharedFields,key))return false;
  const kinds={color:['shine','glow','glow-detail','steam','burst','stars','program'],cycles:['bounce','shake','glow','glow-detail','program'],
    squash:['bounce','program'],count:['burst'],seed:['burst']};
  return !kinds[key]||kinds[key].includes(f.type);
}
export function independentEffect(f){
  const copy=structuredClone(f);
  delete copy.shared;
  return copy;
}

// Resolve the complete write set before publishing one undoable edit.
export function batchEffects(doc,id,targets,{mode,key,value,replacement,keepTiming=true}){
  const scene=doc.manifest.compositions.find(s=>s.id===id);
  if(!scene)throw Error('合成已变化，请重新打开效果库');
  const graph=layerGraph(scene,doc.values),changes=new Map(),seen=new Set();
  if(!targets.length)throw Error('请至少勾选一个效果实例');
  if(mode==='link'&&targets.length<2)throw Error('共享参数需要至少两个效果实例');
  if(mode==='replace')checkEffect(replacement);
  const group=mode==='link'?crypto.randomUUID():null;
  function write(row,index,f){
    if(row.disabled||row.audio||row.removed)throw Error('图层「'+row.name+'」不可编辑，请先解除锁定或取消勾选。未应用任何更改');
    if(!changes.has(row.id))changes.set(row.id,structuredClone(row.effects));
    changes.get(row.id)[index]=checkEffect(f);
  }
  for(const {layer,index} of targets){
    const row=graph.nodes.get(layer),old=row?.effects?.[index];
    const ref=JSON.stringify([layer,index]);
    if(!Number.isInteger(index)||!old||seen.has(ref))throw Error('效果不存在或重复，请刷新后重新选择');
    seen.add(ref);
    if(mode==='replace'){
      const next=independentEffect(replacement);
      if(keepTiming)for(const k of ['duration','delay','loop'])next[k]=old[k];
      next.disabled=!!old.disabled;
      write(row,index,next);
    }else if(mode==='edit'){
      const next={...value,shared:old.shared};
      write(row,index,next);
      for(const [k,token] of Object.entries(old.shared??{})){
        if(old[k]===next[k])continue;
        for(const peer of graph.all)if(!peer.removed)peer.effects?.forEach((f,i)=>{
          if(f.shared?.[k]===token){
            const current=changes.get(peer.id)?.[i]??f;
            write(peer,i,{...current,[k]:next[k]});
          }
        });
      }
    }else{
      if(!supportsField(old,key)||!['link','unlink'].includes(mode))throw Error('所选效果不支持这个参数');
      const shared={...old.shared};
      if(group)shared[key]=group;else delete shared[key];
      write(row,index,{...old,shared,...(group?{[key]:value}:{})});
    }
  }
  return {...doc,values:editLayers(scene,doc.values,Object.fromEntries([...changes].map(([k,effects])=>[k,{effects}])))};
}
