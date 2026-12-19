import {maxLayers} from './src/creation-limits.mjs';
import {normalizeNative} from './creation-native.mjs';
import {expandSeries} from './creation-series.mjs';
// Only independent native layers may omit identity. Persist the expansion before review.
export function creationDefaults(program,{settings,files}){
  program=expandSeries(expandRepeatSyntax(normalizeNative(program)),settings);
  // CSS scales all four identical percentage radii down to 50% when
  // adjacent corners overlap. Store the equivalent editable native value.
  const oversized=o=>o?.kind==='rectangle'&&!o.component&&!o.resourceId&&
    Number.isFinite(o.props?.radius)&&o.props.radius>50&&o.props.radius<=100;
  if(Array.isArray(program?.objects)&&program.objects.some(oversized)){
    program={...program,objects:program.objects.map(o=>oversized(o)?{...o,props:{...o.props,radius:50}}:o)};
  }
  // Resolve only unambiguous native color aliases. Explicit tint wins.
  const color=o=>o?.props?.fill??o?.fill??o?.color;
  const alias=o=>['rectangle','ellipse'].includes(o?.kind)&&!o.component&&!o.resourceId&&!o.part&&
    typeof color(o)==='string'&&/^#[0-9a-f]{6}$/i.test(color(o))&&
    (o.props?.fill!==undefined||o.props?.tint===undefined);
  if(Array.isArray(program?.objects)&&program.objects.some(alias)){
    program={...program,objects:program.objects.map(o=>{
      if(!alias(o))return o;
      const {fill,...props}=o.props??{};
      return {...o,props:{tint:color(o),...props}};
    })};
  }
  const rows=program?.objects;
  if(!Array.isArray(rows)||!rows.some(r=>r&&!r.component&&!r.resourceId&&(r.text!==undefined||r.path!==undefined)&&(r.id===undefined||r.kind===undefined)))return program;
  if(rows.length>2||Object.keys(program).some(k=>!['objects','width','height','seconds','duration','fps','name','references'].includes(k)))return program;
  const kinds=new Set();
  const objects=rows.map(row=>{
    if(!row||Object.keys(row).some(k=>!['id','name','kind','path','text','motion','keys','pivot','size','color','fontSize','from','to'].includes(k)))
      throw Error('复杂图层请明确提供 id 和类型');
    const title=typeof row.text==='string'&&row.text.trim()&&row.path===undefined;
    const image=row.text===undefined&&typeof row.path==='string'&&files.some(f=>f.path===row.path&&f.kind==='image');
    const kind=title?'text':image?'image':null;
    if(!kind||row.kind!==undefined&&row.kind!==kind)throw Error('简写需要标题文字或已选图片路径 '+(row.path??''));
    if(kinds.has(kind))throw Error('同类对象需明确提供独立 id 和类型');
    kinds.add(kind);
    const {width,height}=settings;
    return {id:title?'vb-title':'vb-product',kind,
      ...(rows.length===2?{pivot:[width/2,height*(title ? .16 : .62)]}:{}),...row};
  });
  return {...program,objects};
}

// Some models copy the repeat ID pattern into editableSets.ids or put the
// sampling count next to motion. Expand only an exact, unique repeat match.
// The normal compiler still validates IDs, visibility, timing and independence.
function expandRepeatSyntax(program){
  if(!Array.isArray(program?.objects))return program;
  const patterns=new Map();
  let result=program;
  for(const [i,row] of program.objects.entries()){
    if(typeof row?.id!=='string'||!row.id.includes('{i}'))continue;
    patterns.set(row.id,patterns.has(row.id)?null:row.repeat);
    if(!(row.repeat>1)||row.steps===undefined||!row.motion||typeof row.motion!=='object'||Array.isArray(row.motion))continue;
    const {steps,...rest}=row;
    if(row.motion.steps!==undefined&&row.motion.steps!==steps)throw Error('重复图层运动采样步数冲突 '+row.id);
    if(result===program)result={...program,objects:[...program.objects]};
    result.objects[i]={...rest,motion:{...row.motion,steps}};
  }
  if(!patterns.size||!Array.isArray(program.editableSets))return result;
  let expanded=0;
  for(const [i,set] of program.editableSets.entries()){
    if(typeof set?.ids!=='string'||set.prefix!==undefined||patterns.get(set.ids)!==set.count||
       !Number.isInteger(set.count)||set.count<2||set.count>maxLayers)continue;
    expanded+=set.count;
    if(expanded>maxLayers||set.ids.length>180)throw Error('重复图层声明超限');
    if(result.editableSets===program.editableSets)result={...result,editableSets:[...program.editableSets]};
    result.editableSets[i]={...set,ids:Array.from({length:set.count},(_,n)=>set.ids.replaceAll('{i}',String(n)))};
  }
  return result;
}

// Some JSON replies omit quotes around pivot formulas. Only quote two
// balanced coordinate expressions. The compiler still checks every AST node.
export function quotePivotFormulas(text){
  return text.replace(/"pivot"\s*:\s*\[([a-zA-Z0-9_.,+*/%()\s-]{1,500})\]|"(?:[^"\\]|\\.)*"/g,(match,pair)=>{
    if(!pair||!/[a-zA-Z]/.test(pair))return match;
    let depth=0,split=-1;
    for(let i=0;i<pair.length;i++){
      if(pair[i]==='(')depth++;
      if(pair[i]===')'&&--depth<0)return match;
      if(pair[i]===','&&!depth){
        if(split!==-1)return match;
        split=i;
      }
    }
    if(depth||split<0)return match;
    const coordinates=[pair.slice(0,split).trim(),pair.slice(split+1).trim()];
    if(coordinates.some(s=>!s||s.length>240||/\b(?:null|true|false)\b/.test(s)))return match;
    return '"pivot":'+JSON.stringify(coordinates);
  });
}
