import {legacyEngine,legacyPackage} from './legacy-identity.mjs';
import {layerGraph} from './layers.mjs';
import {hash} from './files.mjs';

// Only rewrite the reviewed Canvas implementation. Never execute legacy entry points.
const sources=[
  "AudioTracks.jsx",
  "Video.jsx",
  "assets.js",
  "bubbleGroups.js",
  "bubbleLayout.js",
  "draw.js",
  "effects/ClearEffects.js",
  "effects/FlyLetter.js",
  "effects/TapEffects.js",
  "index.jsx",
  "lane.js",
  "layerScene.js",
  "layers/Background.js",
  "layers/Bubbles.js",
  "layers/Ending.js",
  "layers/Hand.js",
  "layers/Hud.js",
  "layers/Lane.js",
  "layers/Water.js",
  "math.js",
  "paintFrame.js",
  "rings/RingMotion.js",
  "rings/RingSkin.js",
  "rings/SlotLayout.js",
  "sceneTransforms.js",
  "settings.js",
  "timing.js"
];
const signature='20e53e1b1dca7d8027713a19d1fb2ee4e5cd65b586fcd34a13da0b6e82ae9097';
const bridge=String.raw`import {defaults} from './settings.js';
import {compileTimeline} from './timing.js';
import {buildBubbles} from './bubbleLayout.js';
import {loadAssets} from './assets.js';
import {artwork,prepareFrame,paintFrame} from './paintFrame.js';
import {pose,socket} from './rings/RingMotion.js';
import {period} from './lane.js';
import {slotLayout} from './rings/SlotLayout.js';

const assets=loadAssets(defaults.assets);
const timelines=new WeakMap();
function state(values) {
  let item=timelines.get(values);
  if(item)return item;
  const edit=compileTimeline(undefined,defaults.timing,values.landings,values.timing);
  const rings=[...edit.rounds.map(r=>r.word),...edit.queue].map((word,i)=>({i,word,slots:slotLayout(word,defaults.slots),lands:edit.rounds[i]?.lands??[],clear:edit.rounds[i]?.clear??edit.rounds.at(-1).clear+(i-edit.rounds.length+1)*period}));
  item={edit,rings};timelines.set(values,item);
  return item;
}
async function display({layers,signal}) {
  const {nodes,values}=layers[0];
  const item=state(values);
  const pictures=await assets;
  signal.throwIfAborted();
  item.art??=artwork(pictures,item.edit,buildBubbles(item.edit.rounds),defaults);
  const rows=layers.map(l=>l.row);
  const items=prepareFrame({rows,nodes},item.art);
  const bounds=Object.fromEntries(rows.map(n=>[n.id,null]));
  for(const {n,x,y,w,h} of items)bounds[n.id]={left:x*2-w,top:y*2-h,width:w*2,height:h*2};
  return {bounds,draw:canvas=>paintFrame(canvas,items)};
}
display.pivot=(n,time,scene,values)=>{
  if(n.component==='SwimRing'||n.component==='RingSlot') {
    const r=state(values).rings[n.i],p=n.j==null?pose(r,time/30,defaults.ring):socket(r,n.j,time/30,defaults.ring);
    return [p.x*2,p.y*2];
  }
};
`;

// Older imports have a single draw pass. Add the optional runtime split
// only for the reviewed painter sources. Keep the project files untouched.
export function levelDrawingModules(modules){
  const scene=modules?.get('src/scene.jsx');
  if(!scene?.replaceAll('\r\n','\n').startsWith(bridge))return;
  const sources=new Map(modules);
  const timeline=sources.get('src/timeline-level1.js');
  if(!timeline?.startsWith('export default ')||!timeline.endsWith(';'))return;
  try{JSON.parse(timeline.slice(15,-1));}catch{return;}
  sources.delete('src/timeline-level1.js');
  const code=[...sources].sort().map(([name,text])=>[name,text.replaceAll('\r\n','\n')]);
  if(hash(JSON.stringify(code))!=='16e90e071508c3ae2c3762870e50a4973b186296d25ffc2a6cb8dc1a302861af')return;
  const staged=new Map(modules);
  staged.set('src/scene.jsx',scene.replace('return {bounds,draw:canvas=>paintFrame(canvas,items)};',`
  const [background,lane]=items;
  const fixed=background?.n.component==='IslandBackground'&&lane?.n.component==='SwimLane'&&
    background.n.alpha===1&&lane.n.alpha===1;
  return {bounds,draw:canvas=>paintFrame(canvas,items),staticBase:fixed?{
    key:JSON.stringify([background.tr,lane.tr]),
    draw:canvas=>paintFrame(canvas,items.slice(0,2)),
    overlay:(canvas,restore)=>paintFrame(canvas,[{n:{alpha:1},draw:restore},...items.slice(2)])
  }:undefined};`));
  return staged;
}

export function adaptLevel(read,original,values,paths){
  const files=sources.map(name=>read(legacyEngine+'/level1/'+name).replaceAll('\r\n','\n'));
  if(hash(files.join('\0'))!==signature)throw Error('关卡绘制源码已修改，需要单独适配');
  const manifest=structuredClone(original),s=manifest.compositions[0];
  const oldGraph=layerGraph(s,values),frames=s.timing.duration;
  const modules=new Map();
  for(const [i,name] of sources.entries()){
    if(!name.endsWith('.js')||name==='layerScene.js')continue;
    let text=files[i].replaceAll(legacyPackage+'/', 'vidbricks/');
    if(name==='paintFrame.js')text=text.replace('new Map(rows.filter(n=>n.batch)','new Map(Array.from(nodes.values()).filter(n=>n.batch)');
    if(name==='assets.js')text=text.replace(/^import .+/, "const staticFile = path => '/assets/'+path;");
    if(name==='settings.js')text=text.split('export const schema=')[0].replace(/^(import \{z|const [ni]=).*\n/gm,'');
    if(name==='timing.js')text=text.replace(/^import base .+/, "import base from './timeline-level1.js';");
    modules.set('src/'+name,text);
  }
  modules.set('src/timeline-level1.js','export default '+JSON.stringify(JSON.parse(read('timeline-level1.json')))+';');
  if(frames!==900||s.width!==1080||s.height!==1920)throw Error('关卡尺寸或时长不匹配');
  const defs=Object.create(null);
  Object.assign(manifest,{runtimeVersion:1,contentVersion:1,entry:'src/index.tsx',publicDir:'public',art:'src/scene.jsx',background:'#102a52'});
  Object.assign(s,{animationVersion:1,defaultTimeMode:'source',fps:30,duration:frames,layerEntry:'src/Stage.tsx',capture:'opaque-canvas'});
  const clamp=v=>Math.min(1,Math.max(0,v));
  const voices=oldGraph.all.filter(n=>n.channel==='voice'&&!n.invisible);
  for(const n of s.objects) {
    if(!/^[A-Za-z][A-Za-z0-9_]*$/.test(n.component))throw Error('无效组件名称');

    if(n.audio&&n.file){
      n.family=n.family??n.component;
      n.component='Music';
      const file='level1/audio/'+n.file;
      n.content={asset:{kind:'audio',default:file,options:[{name:n.file,path:file}]}};
      n.props={trimBefore:n.skip,loop:false};
      n.opacity=n.gain*100;
      if(n.channel==='music'){
        const keys=Array.from({length:frames},(_,f)=>{
          const duck=voices.reduce((a,v)=>Math.min(a,.42+.58*clamp(Math.max((v.cutIn-f)/3,(f-v.cutOut)/6))),1);
          return {f,x:0,y:0,scale:100,opacity:100*n.gain*duck*clamp((frames-f)/(.42*30)),ease:'linear'};
        });
        n.keys=keys.filter((k,i)=>!i||i===keys.length-1||Math.abs(2*k.opacity-keys[i-1].opacity-keys[i+1].opacity)>1e-8);
      }
      continue;
    }
    if(n.group&&n.component!=='Folder')n.size=[1080,1920];
    const d=defs[n.component]??={name:n.component,version:1,renderer:'canvas',legacy:true,props:Object.create(null),content:{}};
    for(const [k,v] of Object.entries(n.props||{}))
      d.props[k]??={type:k==='color'?'color':typeof v,label:({text:'文字',color:'颜色',letterSize:'字号',bob:'浮动',arc:'弧度'})[k]||k,editable:true,default:v};
    if(n.id==='scene:background'){
      d.content.asset={type:'image',label:'图像资源',editable:false};
      n.content={asset:{kind:'image',default:'level1/background.png',options:paths}};
    }
  }
  // Only this source-verified painter has these fixed dependencies. They
  // support navigation, while the renderer continues to own their pixels.
  const resources=manifest.resources??={version:1};
  const catalog=resources.components??={};
  const images=new Set(paths.map(o=>o.path));
  for(const [component,file,name,category] of [
    ['LetterBubble','bubble.png','字母泡泡','游戏对象'],['Hand','hand.png','提示手指','引导'],
    ['BubblePop','fx-pop.png','泡泡破裂','特效'],['ClearBurst','fx-clear.png','消除爆炸','特效'],
    ['LandingSplash','fx-splash.png','落槽水花','特效']
  ]){
    const path='level1/'+file;
    if(defs[component]&&images.has(path))catalog[component]??={name,category,assets:[path]};
  }
  manifest.components=Object.values(defs);
  manifest.componentVersions=Object.fromEntries([...Object.keys(defs),'Music'].map(name=>[name,1]));
  const code=bridge+'export default {'+Object.keys(defs).map(n=>n+':display').join(',')+'};\n';

  modules.set('src/scene.jsx',code);
  return {manifest,modules};
}
