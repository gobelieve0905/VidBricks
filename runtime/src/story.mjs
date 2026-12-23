import {maxSeconds} from './creation-limits.mjs';
import {layerGraph} from '../../src/layers.mjs';
import {layerFor} from './insert.mjs';
import {selectScene} from './scene.mjs';

const integer=(n,a,b)=>Number.isSafeInteger(n)&&n>=a&&n<=b;
export function canvasSettings(settings) {
  const {width,height,fps,seconds}=settings;
  if(!integer(width,128,4096)||!integer(height,128,4096)||width%2||height%2)
    throw Error('请选择 128–4096 的偶数宽度与高度');
  if(!Number.isFinite(fps)||fps<1||fps>60||!Number.isFinite(seconds)||seconds<=0||seconds>maxSeconds||Math.round(seconds*fps)<1)
    throw Error('帧率 1–60，时长至少一帧且不超过 '+maxSeconds+' 秒');
  return {width,height,fps,seconds};
}

// The manual storyboard form alone needs an explicit number of cards.
export function format(settings) {
  const {width,height,fps,seconds}=canvasSettings(settings);
  const {count}=settings;
  if(!integer(count,1,Math.round(seconds*fps)))throw Error('镜头数为正整数且不超过总帧数');
  return {width,height,fps,seconds,count};
}
const short=(text,max=120)=>{
  if(text==null)return '';
  if(typeof text!=='string'||text.length>max||text.includes('\0'))throw Error('分镜文字需为 '+max+' 字以内的字符串');
  return text.trim();
};
const tint=color=>{
  if(typeof color!=='string'||!/^#[0-9a-f]{6}$/i.test(color))throw Error('分镜颜色应为 #RRGGBB');
  return color;
};
export function storyboard(shots,settings,files) {
  const {count,seconds,fps}=format(settings);
  if(!Array.isArray(shots)||shots.length!==count)throw Error('请提供 '+count+' 个分镜');
  const media=files.filter(f=>f.kind!=='audio');
  if(shots.some(s=>!Number.isFinite(s?.seconds)||s.seconds<=0||s.seconds>maxSeconds))throw Error('每个分镜时长需在 0–'+maxSeconds+' 秒之间');
  const total=shots.reduce((n,s)=>n+s.seconds,0);
  let end=0,elapsed=0;
  return shots.map((s,index)=>{
    const from=end;
    elapsed+=s.seconds;
    const to=end=Math.round(elapsed/total*seconds*fps);
    if(to-from<Math.min(fps,3))throw Error('分镜过短，请重新分配时长');
    const title=short(s.title,80);
    if(!title)throw Error('每个分镜需要标题');
    return {from,to,seconds:s.seconds,name:short(s.name,48)||title,brand:short(s.brand,48),title,body:short(s.body,200),
      price:short(s.price,40),button:short(s.button,60),background:tint(s.background),ink:tint(s.ink),accent:tint(s.accent),
      media:integer(s.media,0,media.length-1)?s.media:media.length?index%media.length:-1,
      groupBy:s.groupBy==='type'?'type':'object',
      ...(s.music==='independent'?{music:'independent'}:{}),
      layout:['hero','split','poster'].includes(s.layout)?s.layout:'hero',
      enter:s.enter==='fadeIn'?'fadeIn':'scaleIn',exit:s.exit==='scaleOut'?'scaleOut':'fadeOut',
      sound:['bell','pop','rise','none'].includes(s.sound)?s.sound:'bell'};
  });
}

const num=Math.round;
function contrast(hex) {
  const [r,g,b]=hex.slice(1).match(/../g).map(x=>parseInt(x,16));
  return r*.299+g*.587+b*.114>148?'#171719':'#ffffff';
}
function getFontSize(text,width,base) {
  const units=Math.max(...text.split('\n').map(line=>[...line].reduce((n,c)=>n+(/[a-z0-9 .]/.test(c)?.61:/[A-Z]/.test(c)?.78:1),0)));
  return Math.max(4,Math.floor(Math.min(width/Math.max(1,units)*.96,base)));
}

// Every element is a regular layer. All timing is in absolute frames and all
// geometry in composition pixels, exactly as for hand-created layers.
export function buildShot(scene,shot,index,prefix,files,sound,bed) {
  const {width:w,height:h,fps}=scene,{from,to,background,ink,accent,layout}=shot;
  const u=Math.min(w,h),span=to-from,uid=prefix+':s'+(index+1);
  const nodes=[],place=(x,y)=>[num(x*w),num(y*h)];
  nodes.push({id:uid,component:'Group',group:true,scalable:true,name:shot.name,pivot:place(.5,.5),from,to});
  function make(role,name,kind,pivot,size,delay,options={}) {
    const frame=from+Math.min(Math.floor(span*.25),num(delay*fps));
    const layer=layerFor(scene,{id:uid+':'+role,name,kind,frame,to,pivot,...options});
    layer.parentId=uid;layer.role=role;layer.size=size.map(v=>Math.max(1,num(v)));
    if(delay>=0)layer.animation={enter:{type:shot.enter,duration:Math.max(1,num(fps*.36))},
      exit:{type:shot.exit,duration:Math.max(1,num(fps*.22))}};
    nodes.push(layer);
    return layer;
  }
  function rect(role,name,color,x,y,width,height,radius=0,delay=-1) {
    const row=make(role,name,'rectangle',place(x,y),[width,height],Math.max(0,delay));
    if(delay<0)delete row.animation;
    row.props={tint:color,radius};return row;
  }
  const split=w/h>=1.28||(layout==='split'&&w>=h);
  const poster=layout==='poster'&&!split;
  const open=!shot.price&&!shot.button&&!split;
  const column=split?.267:.5,area=split?w*.418:w*.87;
  const left=split?'left':'center';
  function label(role,name,text,x,y,width,base,weight,color=ink,align=left,delay=.12) {
    if(!text)return;
    const fontSize=getFontSize(text,width,base);
    const height=Math.ceil(fontSize*1.24*text.split('\n').length)+2;
    const row=make(role,name,'text',place(x,y),[width,height],delay,{text});
    row.content.color=color;
    row.typography={basis:text,style:{fontSize,fontWeight:weight,lineHeight:1.22,textAlign:align},runs:[]};
    return row;
  }
  rect('background','底色',background,.5,.5,w,h);
  rect('marker','章节色标',accent,split?.087:.105,.066,w*.058,u*.009);
  label('index','镜头编号',String(index+1).padStart(2,'0'),split?.152:.17,.066,w*.06,u*.035,700,ink,'center',0);
  label('brand','品牌',shot.brand,.679,.066,w*.51,u*.039,650,ink,'right',0);
  const imageSize=Math.min(w*(split?.425:open?.823:.8),h*(split?.7:open?.47:.402));
  const imageX=split?.732:.5,imageY=split?.5:poster?(open?.376:.325):open?.618:.51;
  rect('field','商品衬色',accent,imageX,imageY,imageSize*1.07,imageSize*1.07,layout==='hero'?50:6,.03);
  const file=files.filter(f=>f.kind!=='audio')[shot.media];
  // A bound bed must cover the whole shot, including the first frame.
  const bindMusic=bed&&objectMusic(shot);
  const delay=bindMusic?0:.08;
  const focus=file?make('product','商品 · '+file.name,file.kind,place(imageX,imageY),[imageSize,imageSize],delay,{file}):
    rect('product','主图形',ink,imageX,imageY,imageSize*.57,imageSize*.57,layout==='hero'?6:50,delay);
  if(file?.kind==='video')focus.props.volume=0;
  const key=(f,y,scale)=>({f:focus.from+f,x:0,y,scale,opacity:100,ease:'smooth'});
  const last=to-focus.from-1;
  if(last>=4)focus.keys=[key(0,num(.05*u),94),key(Math.min(last-1,Math.max(1,num(fps*.55))),0,100),key(last,-num(.012*u),102)];
  const titleY=split?.32:poster?(open?.746:.62):open?.19:.166;
  label('title','主标题',shot.title,column,titleY,area,Math.min(u*.102,h*.093),800);
  label('body','说明',shot.body,column,split?.46:poster?(open?.846:.697):open?.288:.25,area,Math.min(u*.048,h*.046),500,ink,left,.23);
  label('price','价格',shot.price,column,split?.62:.793,area,Math.min(u*.094,h*.087),800,ink,left,.31);
  if(shot.button) {
    const width=split?Math.min(w*.38,h*.52):w*.62,height=Math.min(u*.14,h*.087);
    const x=split?column-(area-width)/w/2:.5,y=split?.811:.901;
    rect('button-base','按钮底色',accent,x,y,width,height,19,.4);
    label('button','行动按钮',shot.button,x,y,width*.9,Math.min(u*.052,height*.55),700,contrast(accent),'center',.4);
  }
  if(bed){
    // All clips reference one asset. The source offset keeps the song
    // continuous across adjacent shots, even if its loop is shorter.
    const music=layerFor(scene,{kind:'audio',file:bed,id:uid+':music',frame:from,to});
    music.props={loop:true,trimBefore:from};
    music.parentId=uid;
    if(bindMusic){
      focus.link=focus.id;
      Object.assign(music,{link:focus.id,anchor:focus.id,related:true,sync:'start'});
    }
    nodes.push(music);
  }
  if(sound) {
    const fx=layerFor(scene,{kind:'audio',file:sound,id:uid+':sound',name:'入场音效 · '+shot.sound,
      frame:focus.from,to:Math.min(to,focus.from+Math.ceil((sound.duration>0?sound.duration:.46)*fps))});
    delete fx.props;focus.link=focus.id;
    nodes.push({...fx,parentId:uid,component:'AgentSfx',link:focus.id,anchor:focus.id,related:true,sync:'start'});
  }
  // Containers have no drawing or animation of their own.
  function group(key,name,members,pivot){
    if(members.length<2)return;
    const id=uid+':group:'+key;
    const order=nodes.indexOf(members[0]);
    const folder={id,component:'Group',group:true,scalable:true,name,pivot,from,to,parentId:uid};
    for(const layer of members)layer.parentId=id;
    nodes.splice(order,0,folder);
  }
  if(shot.groupBy!=='type'){
    group('product','商品与效果',nodes.filter(n=>['product','field'].includes(n.role)||n.anchor===focus.id),focus.pivot);
    const button=nodes.find(n=>n.role==='button');
    if(button)group('button','行动按钮',nodes.filter(n=>['button-base','button'].includes(n.role)),button.pivot);
  }else{
    group('shapes','图形',nodes.filter(n=>n.component==='Shape'),place(.5,.5));
    group('text','文字',nodes.filter(n=>n.component==='Title'),place(.5,.5));
    // Keep the text group above the product.
    const text=nodes.find(n=>n.id===uid+':group:text');
    if(text){nodes.splice(nodes.indexOf(text),1);nodes.push(text)}
  }
  return nodes;
}

function objectMusic(shot){
  return shot.groupBy!=='type'&&shot.music!=='independent';
}

export function createDocument(doc,id,run) {
  const {settings,shots,parts,prefix,files}=run;
  const {width,height,fps,seconds}=settings;
  const scene={id,layerVersion:1,animationVersion:1,layerEntry:'src/Stage.tsx',width,height,fps,
    timing:{duration:Math.round(fps*seconds),events:[]},shots:shots.map(({name,from,to})=>({name,from,to})),objects:[]};
  const [bed,...voices]=files.filter(f=>f.kind==='audio');
  for(const [i,file] of voices.entries())scene.objects.push({...layerFor(scene,{kind:'audio',file,id:prefix+':stem'+i}),props:{loop:true,trimBefore:0}});
  const splitBed=bed&&shots.some(objectMusic);
  if(bed&&!splitBed)scene.objects.push({...layerFor(scene,{kind:'audio',file:bed,id:prefix+':music'}),props:{loop:true,trimBefore:0}});
  for (const [index,part] of parts.entries())scene.objects.push(...buildShot(scene,shots[index],index,prefix,files,part.sound,splitBed?bed:undefined));
  return replaceScene(doc,id,scene);
}

export function replaceScene(doc,id,scene){
  const source=selectScene(doc.manifest,id);
  const incoming=new Map(scene.objects.map(row=>[row.id,row]));
  const retained=new Set(source.objects.filter(row=>incoming.get(row.id)?.component===row.component).map(row=>row.id));
  // Scene program writes omit editor-owned state. Absence is not deletion.
  for(const key of ['production','translationLocks','regions']){
    if(source[key]!==undefined&&scene[key]===undefined)scene={...scene,[key]:structuredClone(source[key])};
  }
  const manifest={...doc.manifest,contentVersion:1,compositions:doc.manifest.compositions.map(c=>c===source?scene:c)};
  if(scene.effectDefinitions?.length){
    const resources=structuredClone(manifest.resources??{version:1});
    const entries=resources.portable??=[];
    for(const effect of scene.effectDefinitions){
      if(entries.some(t=>JSON.stringify(t.effect)===JSON.stringify(effect)))continue;
      let hash=effect.id;
      for(let i=2;entries.some(t=>t.hash===hash);i++)hash=effect.id+'-'+i;
      entries.push({name:effect.name,hash,effect});
    }
    manifest.resources=resources;
  }
  if(manifest.componentVersions) {
    manifest.componentVersions={...manifest.componentVersions};
    for(const row of scene.objects)manifest.componentVersions[row.component]??=1;
  }
  const values=structuredClone(doc.values);
  const layerState=values.layers?.[id];
  if(layerState){
    const families=new Set();
    for(const row of layerGraph(source,doc.values).all){
      const edit=layerState.edits?.[row.id];
      if(edit?.source&&retained.has(edit.source)&&!incoming.has(row.id))retained.add(row.id);
      if(retained.has(row.id))families.add(row.family);
    }
    for(const key of Object.keys(layerState.edits??{}))if(!retained.has(key))delete layerState.edits[key];
    for(const key of Object.keys(layerState.components??{}))if(!families.has(key))delete layerState.components[key];
    if(!retained.size)delete values.layers[id];
  }
  for(const row of layerGraph(source,doc.values).all)if(!retained.has(row.id))
    for(const key of ['positions','scales','scalesX','scalesY','content'])if(values[key])delete values[key][row.id];
  const keep=new Set(manifest.compositions.flatMap(c=>(c.timing?.events??[]).flatMap(e=>[e.id,e.legacyKey])));
  for(const event of source.timing?.events??[]) {
    if(values.timing&&!keep.has(event.id))delete values.timing[event.id];
    if(event.legacyKey&&!keep.has(event.legacyKey))delete values.landings[event.legacyKey];
  }
  return {manifest,values};
}
