import {evaluateProgram,validateProgram} from './effect-source.mjs';
import {interpolateCurve,editLayers,layerGraph} from '../../src/layers.mjs';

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
  ['burst','星星爆炸',.7],['shake','左右震动',.35],['pulse','呼吸缩放',1.6]
].map(([type,name,duration])=>({type,name,id:'vb-'+type,version:'1.0.0',duration,delay:0,
  strength:1,color:'#ffcf47',count:16,seed:17,loop:['glow','pulse'].includes(type),squash:.25,cycles:2,...(programs[type]?{program:programs[type]}:{})}));
const finite=(v,a,b)=>Number.isFinite(v)&&v>=a&&v<=b;
export function checkEffect(f){
  if(!f||typeof f.loop!=='boolean'||typeof f.color!=='string'||!Number.isInteger(f.count)||!Number.isInteger(f.seed)||typeof f.name!=='string'||!f.name.trim()||f.name.length>160||typeof f.id!=='string'||!/^[\w-]{1,100}$/.test(f.id)||
    !finite(f.duration,.001,86400)||!finite(f.delay,-86400,86400)||!finite(f.strength,0,10)||
    !/^#[\da-f]{6}$/i.test(f.color)||!finite(f.count,1,128)||!finite(f.seed,0,1e9)||!finite(f.cycles,1,30)||!finite(f.squash,0,1))
    throw Error('效果参数无效');
  if(f.type!=='program'&&f.type!=='keys'&&!templates.some(t=>t.type===f.type))throw Error('此版本不支持该效果');
  if(f.program!==undefined||f.type==='program')validateProgram(f.program);
  else if(f.type==='keys'){
    if(!Array.isArray(f.keys)||f.keys.length<2||f.keys.length>4096||f.keys[0].t!==0||f.keys.at(-1).t!==1)throw Error('关键帧数量无效');
    f.keys.forEach((k,i)=>{
      if(!finite(k.t,0,1)||(i&&k.t<=f.keys[i-1].t)||!['x','y','scale','opacity'].every(p=>finite(k[p],-1e6,1e6))||
        !(Array.isArray(k.ease)?k.ease.length===4&&k.ease.every(n=>finite(n,0,1)):['hold','linear','smooth','in','out'].includes(k.ease)))throw Error('关键帧无效');
    });
  }
  return f;
}
export function extractKeys(keys,fps,name){
  if(!keys||keys.length<2)throw Error('请选中至少有两个关键帧的图层');
  const a=keys[0],span=keys.at(-1).f-a.f;
  return checkEffect({...templates[0],program:undefined,type:'keys',id:crypto.randomUUID(),name,duration:span/fps,
    keys:keys.map(k=>({...k,t:(k.f-a.f)/span,x:k.x-a.x,y:k.y-a.y,scale:k.scale-a.scale,opacity:k.opacity-a.opacity}))});
}
export function sampleEffects(stack,time,width,height){
  const transforms=[],filters=[],overlays=[];
  let opacity=1;
  for(const f of stack??[]){
    if(f.disabled||time<f.delay)continue;
    const elapsed=(time-f.delay)/f.duration;
    if(!f.loop&&elapsed>1&&f.type!=='keys')continue;
    const p=f.loop?elapsed%1:Math.min(1,elapsed),s=f.strength,c=f.color;
    const wave=Math.sin(2*Math.PI*p*f.cycles),fade=1-p;
    switch(f.program?'program':f.type){
      case 'program':{
        const v=evaluateProgram(f.program,{p,t:p*f.duration,width,height,strength:s,cycles:f.cycles,squash:f.squash,pi:Math.PI});
        transforms.push('translate('+v.x+'px,'+v.y+'px) rotate('+v.rotate+'deg) scale('+v.sx+','+v.sy+')');
        opacity*=v.opacity;
        if(v.glow)filters.push('drop-shadow(0 0 '+v.glow+'px '+c+')');
        if(v.blur)filters.push('blur('+v.blur+'px)');
        break;
      }
      case 'bounce':{
        const bounce=s*wave*fade*fade;
        const size=Math.min(1,p*6)+bounce*.32;
        transforms.push('scale('+(size+bounce*f.squash)+','+(size-bounce*f.squash)+')');break;
      }
      case 'pulse':transforms.push('scale('+(1+s*.08*(1-Math.cos(p*2*Math.PI)))+')');break;
      case 'shake':transforms.push('translateX('+wave*fade*s*10+'%)');break;
      case 'glow':filters.push('drop-shadow(0 0 '+Math.min(width,height)*.12*s*(.85+.15*wave)+'px '+c+')');break;
      case 'shine':overlays.push({inset:0,background:'linear-gradient(110deg,transparent '+(140*p-40)+'%,'+c+' '+(140*p-20)+'%,transparent '+140*p+'%)',mixBlendMode:'screen',opacity:Math.min(1,s*.7)*Math.sin(Math.PI*p)});break;
      case 'burst':{
        let seed=f.seed;
        const random=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
        for(let i=0;i<f.count;i++){
          const a=random()*Math.PI*2,r=(30+random()*60)*s*(1-fade**3);
          overlays.push({left:50+Math.cos(a)*r+'%',top:50+Math.sin(a)*r+'%',width:'6%',aspectRatio:'1',background:c,
            transform:'rotate('+360*p+'deg)',opacity:fade,clipPath:'polygon(50% 0,64% 36%,100% 50%,64% 64%,50% 100%,36% 64%,0 50%,36% 36%)'});
        }break;
      }
      case 'keys':{
        const index=f.keys.findIndex(k=>k.t>=p);
        const right=index<0?f.keys.length-1:Math.max(1,index);
        const a=f.keys[right-1],b=f.keys[right];
        const u=p>=b.t?1:interpolateCurve((p-a.t)/(b.t-a.t),a.ease);
        const v=k=>s*(a[k]+(b[k]-a[k])*u);
        transforms.push('translate('+v('x')+'px,'+v('y')+'px) scale('+Math.max(0,1+v('scale')/100)+')');
        opacity*=Math.max(0,1+v('opacity')/100);break;
      }
    }
  }
  return {transform:transforms.join(' '),filter:filters.join(' '),opacity,overlays};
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
