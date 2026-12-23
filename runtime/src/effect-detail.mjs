import {programUses} from './effect-source.mjs';

export const detailParameters=[
  {key:'radius',label:['光晕半径','Glow radius'],types:['glow','glow-detail']},
  {key:'density',label:['蒸汽密度','Steam density'],types:['steam']},
  {key:'intensity',label:['效果幅度','Effect intensity'],types:['bounce','shake','pulse','program']}
].map(item=>Object.freeze({...item,unit:'%',min:0,max:300,initial:100,animatable:true,clock:'effectSeconds'}));

// Percentages multiply the original time-varying result, never replace it.
export function parameter(f){
  const spec=detailParameters.find(item=>item.types.includes(f.type));
  if(spec?.key==='intensity'&&(f.program?!programUses(f.program,'strength'):f.type==='program'))return;
  return spec;
}
export function validateDetail(f){
  if(f.type==='glow-detail'&&!f.detail)throw Error('缺少光晕参数');
  if(f.type==='steam'&&f.program)throw Error('蒸汽效果不接受其他绘制程序');
  if(f.detail===undefined)return;
  const spec=parameter(f),d=f.detail;
  const valid=v=>Number.isFinite(v)&&v>=spec.min&&v<=spec.max;
  if(!spec||f.type==='glow'||!d||Object.keys(d).some(k=>!['key','value','keys'].includes(k))||d.key!==spec.key||!valid(d.value)||!Array.isArray(d.keys)||d.keys.length>4096||
    d.keys.some((k,i)=>!k||Object.keys(k).some(name=>!['at','value'].includes(name))||!valid(k.value)||!Number.isFinite(k.at)||k.at<0||k.at>86400||(i&&k.at<=d.keys[i-1].at)))
    throw Error('效果参数或关键帧超出范围');
}
export function detailValue(f,time){
  const d=f.detail;
  if(!d)return 100;
  if(!d.keys.length)return d.value;
  const right=d.keys.findIndex(k=>k.at>=time);
  if(right<0||time<d.keys[0].at)return 100;
  const b=d.keys[right];
  if(b.at===time)return b.value;
  const a=d.keys[right-1];
  return a.value+(b.value-a.value)*(time-a.at)/(b.at-a.at);
}
export function setDetail(f,value,at){
  const spec=parameter(f);
  if(!spec)throw Error('效果没有对应控制');
  const copy=structuredClone(f);
  if(value===null){
    if(copy.type==='glow-detail')copy.type='glow';
    delete copy.detail;
    return copy;
  }
  if(copy.type==='glow')copy.type='glow-detail';
  const d=copy.detail??={key:spec.key,value:spec.initial,keys:[]};
  if(at===undefined){if(d.keys.length)throw Error('请调整当前关键帧或先重置');d.value=value;}
  else{
    d.keys=d.keys.filter(k=>k.at!==at);
    d.keys.push({at,value});
    d.keys.sort((a,b)=>a.at-b.at);
  }
  validateDetail(copy);
  return copy;
}
export function vapor(f,p,gain){
  const parts=[];
  for(let i=0;i<f.count;i++){
    const t=(p+i/f.count)%1;
    const x=50+Math.sin(i*2.4+t*4)*12;
    parts.push({left:x+'%',bottom:100*t+'%',width:(8+24*t)+'%',aspectRatio:'1',borderRadius:'50%',
      background:f.color,opacity:Math.min(1,.18*Math.sin(Math.PI*t)*f.strength*gain),filter:'blur(5px)'});
  }
  return parts;
}
