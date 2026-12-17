import {layerGraph,layerData} from '../../src/layers.mjs';
import {contentValue,setContentValue} from '../../src/content.mjs';
import {validTextStyle,reflow} from '../../src/typography.mjs';
import {selectScene} from './scene.mjs';
import {layerFor,lengthOf} from './insert.mjs';

export function textRows(doc,id) {
  const scene=selectScene(doc.manifest,id);
  return layerGraph(scene,doc.values).all.filter(n=>!n.removed&&typeof n.content?.text==='string').map(n=>({
    id:n.id,key:n.id,name:n.name,text:contentValue(doc.values,n,'text'),from:n.cutIn,to:n.cutOut,
    protected:n.disabled||!!n.protect?.includes('text'),literal:n.role==='brand'||n.role==='price'||/^[\d\s.,£¥€￥$%:/+–-]*$/.test(n.content.text)}));
}
export function collectText(doc,id,variants) {
  const rows=textRows(doc,id);
  const master=new Map(rows.map(row=>[row.id,row.text]));
  for(const [variant,version] of variants) {
    for(const row of textRows(version,id))if(master.get(row.id)!==row.text)
      rows.push({...row,key:variant.id+'|'+row.id,name:variant.name+' · '+row.name,variant:variant.id});
  }
  return rows;
}
export function mergeTranslation(entry,row,text,locked=entry?.locked??false) {
  if(typeof text!=='string'||text.length>4000||text.includes('\0'))throw Error('译文无效 '+row.name);
  return {text,source:row.text,locked};
}
export const needsReview=(entry,row)=>Boolean(entry&&entry.source!==row.text);
export function translateBatch(entries,rows,answer) {
  if(!Array.isArray(answer.items)||answer.items.length!==rows.length)throw Error('请逐行返回完整译文');
  const next={...entries};
  const found=new Set();
  for(const {key,text} of answer.items) {
    const row=rows.find(r=>r.key===key);
    if(!row||found.has(key)||typeof text!=='string'||!text.trim())throw Error('译文编号或内容无效 '+key);
    found.add(key);
    if(!entries[key]?.locked&&!row.protected&&!row.literal)next[key]=mergeTranslation(entries[key],row,text);
  }
  return next;
}
export function subtitleLines(input,scene) {
  const entries=[];
  const time=token=>{
    if(/^\d+$/.test(token))return Number(token);
    const match=/^(\d+):(\d\d):(\d\d)[,.](\d{3})$/.exec(token);
    if(!match)throw Error('字幕时间格式应为帧号或 SRT 时间');
    return Math.round((+match[1]*3600+ +match[2]*60+ +match[3]+ +match[4]/1000)*scene.fps);
  };
  const lines=input.trim().split(/\r?\n/);
  for(let i=0;i<lines.length;i++) {
    const line=lines[i].trim();
    if(!line||/^\d+$/.test(line)&&lines[i+1]?.includes('-->'))continue;
    const match=/^(\S+)\s+(?:-->\s+)?(\S+)(?:\s+(.+))?$/.exec(line);
    if(!match)throw Error('无法解析字幕第 '+(i+1)+' 行');
    const from=time(match[1]),to=time(match[2]);
    let text=match[3]??'';
    if(!text&&line.includes('-->'))while(lines[i+1]?.trim())text+=(text?'\n':'')+lines[++i].trim();
    if(!text||text.length>1000||from<0||to<=from||to>lengthOf(scene)||from<(entries.at(-1)?.to??0))
      throw Error('字幕缺少文案、重叠或超出合成 · '+from);
    entries.push({from,to,text});
  }
  return entries;
}
const cap=(v,min,max)=>Math.max(min,Math.min(v,max));
function localizedType(row,source,text,prefs) {
  const type=reflow(row.typography??{basis:source,style:{},runs:[]},text);
  const style={...type.style};
  if(prefs.family)style.fontFamily=prefs.family;
  if(prefs.align)style.textAlign=prefs.align;
  if(prefs.wrap!==undefined)style.wrap=prefs.wrap;
  if(prefs.lineHeight)style.lineHeight=prefs.lineHeight;
  const size=(style.fontSize??28)*(prefs.scale??100)/100;
  if(!Number.isFinite(size)||size<1||size>2048||!validTextStyle(style))throw Error('语言排版参数无效');
  // Let the browser use the real glyphs, weights, tracking and line heights.
  // A derived view holds the nominal size, never a device-specific result.
  style.fontSize=cap(Math.floor(size*10)/10,4,1024);
  return {...type,style};
}
function localizedMedia(object,media) {
  if(!media)return object;
  if(object.content?.asset?.kind!==media.kind)throw Error('本地化素材类型错误 '+object.name);
  const asset={...object.content.asset};
  if(!asset.options.some(o=>o.path===media.path))asset.options=[...asset.options,{path:media.path,name:media.name}];
  return {...object,content:{...object.content,asset},...(media.duration?{mediaDuration:media.duration}:{})};
}

export function applyLocale(doc,master,id,choice,item) {
  const source=selectScene(doc.manifest,id);
  const scene={...source,objects:source.objects.map(n=>localizedMedia(n,item.media?.[n.id])),translationLocks:[],localeFit:{}};
  const {width:w,height:h}=scene;
  const reference=new Map(textRows(master,id).map(r=>[r.id,r.text]));
  let values=structuredClone(doc.values);
  const data=layerData(scene,values);
  for(const row of layerGraph(scene,values).all) {
    if(row.removed)continue;
    const media=item.media?.[row.id];
    if(media)values=setContentValue(values,row,'asset',media.path);
    if(row.content?.text===undefined)continue;
    const original=contentValue(values,row,'text');
    const key=choice.variant&&reference.get(row.id)!==original?choice.variant+'|'+row.id:row.id;
    const entry=Object.hasOwn(item.translations??{},key)?item.translations[key]:undefined;
    const text=entry?.text??original;
    if(entry?.locked)scene.translationLocks.push(row.id);
    if(entry)values=setContentValue(values,row,'text',text);
    if(entry||item.type) {
      const typography=localizedType(row,original,text,item.type??{});
      if(item.type?.fit!==false)scene.localeFit[row.id]=typography.style.fontSize;
      data.edits[row.id]={...data.edits[row.id],typography};
    }
  }
  values.layers={...values.layers,[id]:data};
  if(item.voice) {
    const voice=layerFor(scene,{kind:'audio',file:item.voice,id:item.id+':voice',name:'配音 · '+item.name,
      duration:item.voice.duration,frame:item.voice.from??0});
    scene.objects.push({...voice,role:'voice'});
  }
  for(const [i,caption] of (item.captions??[]).entries()) {
    const {from,to,text}=caption;
    const layer=layerFor(scene,{kind:'text',id:item.id+':caption:'+i,text,frame:from,to,name:'字幕 '+(i+1)});
    const fontSize=Math.max(8,Math.round(Math.min(w,h)*.041));
    const height=Math.ceil(fontSize*1.28*text.split('\n').length)+2;
    layer.role='subtitle';layer.size=[Math.round(w*.88),height];
    layer.pivot=[w/2,Math.round((item.captionY??82)*h/100)];
    layer.typography={basis:text,runs:[],style:{fontSize,fontFamily:item.type?.family||'system-ui',
      stroke:Math.max(.5,fontSize*.05),strokeColor:'#171717',shadowY:2,shadowBlur:3}};
    scene.objects.push(layer);
  }
  const manifest={...doc.manifest,compositions:doc.manifest.compositions.map(c=>c===source?scene:c)};
  if(manifest.componentVersions) {
    manifest.componentVersions={...manifest.componentVersions};
    for(const n of scene.objects)manifest.componentVersions[n.component]??=1;
  }
  return {manifest,values};
}
