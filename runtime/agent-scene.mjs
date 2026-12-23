import {projectBytes} from '../src/project-size.mjs';
import {cleanBrief} from './src/creation-requirements.mjs';
import {maxLayers,maxMotionKeys} from './src/creation-limits.mjs';
import {creationDefaults} from './creation-defaults.mjs';
import {temporary,placeholder,checkDeliveryScene,hasOutput} from './src/delivery-check.mjs';
import {materialize} from './src/rule-engine.mjs';
import {expand} from './creation-layer.mjs';
import {objectTracks} from './object-tracks.mjs';
import {importPart,resolveAnchors} from './src/editor/custom-parts.mjs';
import {checkEffect,templates,supportsField} from './src/effects.mjs';
import {layerGraph} from '../src/layers.mjs';
import {bindingSummary} from './creation-diagnostics.mjs';
import {instanceFields} from '../src/key-edits.mjs';
import {expandParts} from './creation-parts.mjs';

// Validate actual editor nodes, not the number of elements drawn inside JSX.
// A prefix addresses instance roots, excluding their namespaced children.
function checkInstances(scene,sets,repeated,expected){
  if(!Array.isArray(sets)||sets.length>maxLayers)throw Error('editableSets 应为独立实例集合数组');
  const graph=layerGraph(scene,{});
  const visible=new Set(),paths=new Set();
  for(const n of graph.all){
    if(n.group||n.invisible||n.cutIn>=n.cutOut||n.disabled)continue;
    const parents=graph.ancestors(n);
    if(!hasOutput(n)||!parents.every(hasOutput))continue;
    if(n.content?.asset?.default)paths.add(n.content.asset.default);
    if(n.audio)continue;
    visible.add(n.id);
    for(const parent of parents)visible.add(parent.id);
  }
  const subjects=new Set(scene.trackIds??[]);
  if(subjects.size&&[...subjects].some(id=>!visible.has(id)||graph.ancestors(graph.nodes.get(id)).some(n=>subjects.has(n.id))))
    throw Error('模拟主体必须绑定可见且互不嵌套的独立图层');
  for(const set of [...repeated,...sets]){
    // A named singleton is an explicit binding, never a count inferred
    // from a prefix. It still has to resolve to a visible editable root.
    const single=set?.count===1&&typeof set.name==='string'&&set.name.trim()&&
      set.prefix===undefined&&Array.isArray(set.ids)&&set.ids.length===1&&typeof set.ids[0]==='string';
    if(!set||!Number.isInteger(set.count)||(!single&&set.count<2)||set.count>maxLayers)
      throw Error('重复主体的 count 应为实际实例数，至少 2。单对象请设置 role 或用名称和唯一的明确 ID 绑定');
    let ids=set.ids;
    if(typeof set.prefix==='string'&&set.prefix){
      const matches=n=>n.id.startsWith(set.prefix);
      ids=graph.all.filter(n=>matches(n)&&!graph.ancestors(n).some(matches)).map(n=>n.id);
    }
    const unique=new Set(Array.isArray(ids)?ids:[]);
    if(!Array.isArray(ids)||ids.length!==set.count||unique.size!==set.count||
      ids.some(id=>!visible.has(id)||graph.ancestors(graph.nodes.get(id)).some(p=>unique.has(p.id))))
      throw Error((set.name||'重复主体')+' 需要 '+set.count+' 个互不嵌套、可独立编辑的图层或组。'+
        bindingSummary(set,ids,unique,visible,graph)+'。核对绑定和实际主体，保留正确轨道，不能在一个组件内部绘制所有实例');
    for(const id of ids)subjects.add(id);
  }
  if(expected!==undefined&&!subjects.size&&visible.size>=expected){
    for(const row of graph.all)if(visible.has(row.id)&&!row.group&&!row.audio&&
      row.role!=='background'&&row.component!=='Backdrop')subjects.add(row.id);
  }
  const results=new Set(scene.timing.events.map(e=>e.result).filter(Boolean));
  const independent=[...subjects].filter(id=>!results.has(id)&&!graph.ancestors(graph.nodes.get(id)).some(n=>subjects.has(n.id)));
  if(expected!==undefined&&(!Number.isSafeInteger(expected)||expected<1||expected>maxLayers||independent.length<expected))
    throw Error('用户要求 '+expected+' 个可编辑主体，仅绑定 '+independent.length+' 个，请提供独立图层或通过 editableSets、simulation 明确绑定，禁止整屏代绘');
  return {paths,subjects:[...subjects]};
}
// Timing cuts, clips and custom drawing code may change what is visible,
// but none proves that an editable property moves or a game is playable.
export function motionSources(scene,components=[]){
  const custom=new Set(components.map(c=>c.name));
  const summary={tracks:0,cutsOnly:0,clips:0,custom:0};
  const channels=['x','y','scale','scaleX','scaleY','opacity','rotate','rotation'];
  for(const row of scene.objects){
    if(row.audio||row.disabled)continue;
    const keys=row.keys;
    const moving=row.animation||row.effects?.length||
      keys?.some(k=>channels.some(c=>k[c]!==keys[0][c]));
    if(moving)summary.tracks++;
    const visible=row.opacity!==0||moving||keys?.some(k=>k.opacity>0);
    if(visible&&row.component==='Video')summary.clips++;
    if(visible&&custom.has(row.component))summary.custom++;
    if(!moving&&row.component!=='Video'&&!custom.has(row.component)&&
      (row.from>0||row.to<scene.timing.duration))summary.cutsOnly++;
  }
  return summary;
}
// The host supplies verified pixel receipts separately from scene.json.
// Reusable notes are optional when the host has the matching receipt.
export function checkReferenceAnalysis(program,files,observed,{allowMissing=false}={}){
  const analyses=new Map(program.references?.map(r=>[r.path,r])),evidence=[];
  for(const f of files.filter(f=>f.reference&&f.kind==='video')){
    const analysis=analyses.get(f.path);
    evidence.push({asset:f.path,source:observed?.has(f.path)?'currentPixels':'selfReport',observed:null});
    if(!observed?.has(f.path)&&!['composition','motion','rhythm'].every(k=>typeof analysis?.[k]==='string'&&analysis[k].trim())){
      if(allowMissing){evidence.at(-1).source='unverified';continue;}
      throw Error('需分析引用视频 '+f.path+'。用 video_pick 自选原片帧，或在 references 记录 path、composition、motion、rhythm。');
    }
  }
  return evidence;
}

export function compileScene(program,{id,settings,files,brief,expectedSubjects,replayCache,intent,observedReferences,deferReferenceAnalysis,deferMotion=false},portable=[]){
  if(!program||typeof program!=='object'||program.events!==undefined&&!Array.isArray(program.events))throw Error('请提供有效的场景对象和 events 数组');
  program=creationDefaults(program,{settings,files});
  const metrics=program.playback?{}:undefined;
  const isolated=intent?.user?.previewOnly===true;
  if(!isolated&&temporary(program))throw Error('请先完成正式画面，原型或占位方案不能交付');
  const definitions=program.objects;
  program=materialize(program,Math.round(settings.seconds*settings.fps),{cache:replayCache,stats:metrics});
  const tracked=program.simulation!==undefined;
  program=objectTracks(program,Math.round(settings.seconds*settings.fps));
  const resources=new Map(portable.map(t=>[t.hash,t]));
  if(program.effectDefinitions!==undefined){
    if(!Array.isArray(program.effectDefinitions)||program.effectDefinitions.length>64)throw Error('效果定义不能超过 64 个');
    for(const definition of program.effectDefinitions){
      if(!definition?.id)throw Error('请提供效果标识');
      const effect=checkEffect({...templates[0],type:'program',program:undefined,...definition});
      if(resources.has(effect.id)&&JSON.stringify(resources.get(effect.id).effect)!==JSON.stringify(effect))throw Error('请使用新的效果标识');
      resources.set(effect.id,{effect});
    }
  }
  const {width,height,fps,seconds}=settings,duration=Math.round(seconds*fps);
  for(const [k,v] of Object.entries({width,height,fps,seconds,duration}))
    if(program[k]!=null&&program[k]!==v)throw Error('输出规格不符，'+k+' 必须为 '+v);
  const scene={id,layerVersion:1,animationVersion:1,layerEntry:'src/Stage.tsx',width,height,fps,
    timing:{duration,events:program.events??[]},objects:[],shots:[{name:program.name||id,from:0,to:duration}]};
  if(typeof scene.shots[0].name!=='string'||!Array.isArray(program.objects)||!program.objects.length)
    throw Error('请提交含 objects 的分层场景，不能只给广告分镜或文字说明');
  if(program.shots!==undefined){
    if(!Array.isArray(program.shots)||!program.shots.length||program.shots.length>duration||
      program.shots.some((s,i)=>typeof s?.name!=='string'||!s.name.trim()||s.from!==(i?program.shots[i-1].to:0)||
      !Number.isSafeInteger(s.to)||s.from>=s.to)||program.shots.at(-1).to!==duration)
      throw Error('shots 请按顺序提供连续覆盖全片的 name、from、to 帧区间');
    scene.shots=program.shots.map(({name,from,to})=>({name,from,to}));
  }
  if(program.effectDefinitions?.length)scene.effectDefinitions=program.effectDefinitions.map(t=>resources.get(t.id).effect);
  if(program.references!=null&&(!Array.isArray(program.references)||
    program.references.some(r=>!r||typeof r.path!=='string'||!files.some(f=>f.path===r.path&&f.reference))))
    throw Error('references 应列出实际引用的素材路径');
  const assets=new Map(files.map(f=>[f.path,f]));
  if(!deferReferenceAnalysis)checkReferenceAnalysis(program,files,observedReferences);
  const rows=new Map();
  let total=0,bytes=0;
  function add(row,i){
    bytes+=Buffer.byteLength(JSON.stringify(row));
    if(bytes>projectBytes||scene.objects.length>=maxLayers)throw Error('请精简重复图层数据，最多 '+maxLayers+' 层');
    const layer=expand(row,scene,assets,i,rows);
    const literal=layer.content?.text;
    if(!isolated&&temporary(row))throw Error('图层 '+row.id+' 仍为临时占位，请换成正式素材或实现');
    if(placeholder(literal)&&[brief,...(intent?.user?.revisions??[])].some(text=>
      String(text).normalize('NFKC').toLowerCase().split(/[，,。；;！!\n]/).some(part=>
        !/(?:不要|禁止|不能|去掉|移除|勿|不得|\b(?:no|avoid|without|remove)\b)/i.test(part)&&
        part.includes(literal.normalize('NFKC').trim().toLowerCase()))))
      layer.literalText=literal;
    rows.set(layer.id,layer);
    // Count the per-layer motion tracks before adding shared effect references.
    total+=(layer.keys?.length??0)+(layer.effects?.[0]?.keys?.length??0);
    if(total>maxMotionKeys)throw Error('请减少运动采样点，总关键帧不超过 '+maxMotionKeys);
    if(row.effects){
      if(layer.audio||!Array.isArray(row.effects)||row.effects.length>32)throw Error('无效效果列表');
      const requested=row.effects.map(ref=>{
        const fx=resources.get(ref.id)?.effect;
        if(!fx)throw Error('未找到工程效果 '+ref.id);
        const params=ref.params??{};
        if(Object.keys(params).some(k=>!['duration','strength','loop','color','seed','count','delay','squash','cycles'].includes(k)))throw Error('效果参数不支持');
        const effect=checkEffect({...fx,...params,delay:(params.delay??fx.delay)+i*(ref.stagger??0)});
        for(const key of Object.keys(params))if(!supportsField(effect,key))
          throw Error(layer.id+' 的效果 '+ref.id+' 未使用参数 '+key+'，请在效果表达式中接入该参数或使用对应的效果通道');
        return effect;
      });
      layer.effects=[...layer.effects??[],...requested];
      if(layer.effects.length>32)throw Error('每层最多 32 个效果');
    }
    scene.objects.push(layer);
    return layer;
  }
  const repeated=[],anchors={pending:[],reserved:new Set()};
  for(const template of program.objects){
    if(!template||typeof template.id!=='string')throw Error('每个对象需提供有效的图层 ID');
    const n=template.repeat??1;
    if(!Number.isInteger(n)||n<1||n>maxLayers||n>1&&!template.id?.includes('{i}'))throw Error('repeat 需为 1–'+maxLayers+' 的整数，重复层的 id 需含 {i}');
    const ids=[];
    const {instances,...base}=template;
    if(instances!==undefined&&(!instances||typeof instances!=='object'||Array.isArray(instances)||n===1||
      Object.entries(instances).some(([key,changes])=>!/^([1-9]\d*|0)$/.test(key)||Number(key)>=n||
        !changes||typeof changes!=='object'||Array.isArray(changes)||Object.keys(changes).some(field=>
          !instanceFields.has(field)))))
      throw Error(template.id+' 实例修改字段或序号无效');
    for(let i=0;i<n;i++){
      const row=instances?.[i]?{...base,...instances[i]}:base;
      const layer=add(row.part||row.resourceId?{...row,kind:'group'}:row,i);
      if(row.resourceId){
        const item=resources.get(row.resourceId);
        if(!item?.part||item.part.drawing||item.part.logic||row.part)throw Error('请选择已导入的独立数据组件');
        layer.resourceId=item.hash;
        const deps=item.part.assets.map(k=>assets.get(k));
        if(deps.some(t=>!t))throw Error('请同时选择组件依赖的工程素材');
        let sequence=0;
        const empty={...scene,objects:[]};
        const {doc,root}=importPart({manifest:{compositions:[empty]},values:{}},empty,layer.from,
          {...item,files:deps,bindings:row.anchorBindings},kind=>'vb-'+kind+'-'+layer.id+'-'+(++sequence),anchors);
        const children=doc.manifest.compositions[0].objects;
        const base=children.find(n=>n.id===root);
        const delta=base.pivot.map((v,k)=>layer.pivot[k]-v);
        for(const child of children){
          if(child===base)child.parentId=layer.id;
          child.pivot=child.pivot.map((v,k)=>v+delta[k]);
          const offset=doc.values.positions?.[child.id],scale=doc.values.scales?.[child.id];
          if(!child.keys&&(offset||scale))child.keys=[{f:0,x:offset?.[0]??0,y:offset?.[1]??0,scale:scale??100,opacity:child.opacity??100,ease:'linear'}];
          bytes+=Buffer.byteLength(JSON.stringify(child));
          if(bytes>projectBytes||scene.objects.length>=maxLayers)throw Error('展开组件后超出合成限制');
          scene.objects.push(child);
        }
      }
      ids.push(layer.id);
      if(row.part)expandParts(row,layer,i,program.parts,scene,rows,add);
    }
    if(n>1&&(base.part?program.parts[base.part].some(c=>c.kind!=='audio'&&!c.audio):base.kind!=='audio'&&base.kind!=='group'&&!base.audio))
      repeated.push({name:base.part,count:n,ids});
  }
  if(program.playback){
    const owned=new Set(program.playback.segments.flatMap(s=>[...s.bodies.map(b=>b.id),...s.rules.flatMap(r=>r.targets??[])]));
    const dormant=definitions.filter(row=>owned.has(row.id)&&!rows.has(row.id));
    if(dormant.length){
      const start=scene.objects.length;
      for(const row of dormant){
        if(row.part||row.resourceId)throw Error('休眠对象需要独立图层 '+row.id);
        const layer=add(row,0);
        if(row.from===undefined)layer.autoStart=true;
      }
      scene.dormantLayers=scene.objects.splice(start);
    }
  }
  if(isolated)scene.previewPrototype=true;
  if(program.playback)scene.playback=structuredClone(program.playback);
  if(tracked){
    scene.trackIds=program.trackIds;
    for(const item of program.simulation.objects)if(item.team!==undefined)
      rows.get(item.id).logic={team:item.team.trim()};
  }
  for(const child of scene.objects){
    const parent=child.parentId&&rows.get(child.parentId);
    if(parent&&!parent.group){
      const reason=child.id+' 的父级必须是组，当前指向 '+parent.id;
      throw Object.assign(Error(reason),{issue:{code:'TRACK_BINDING',object:child.id,frame:child.from,reason,
        fix:'将 parentId 指向现有组，或新增 kind:group 并将原父层和子层放入组，保留原父层的画面和运动。'}});
    }
  }
  // Resolve against the completed scene, including targets declared after the component.
  resolveAnchors(scene,{},anchors.pending);
  const {paths,subjects}=checkInstances(scene,program.editableSets??[],repeated,expectedSubjects);
  const visuals=scene.objects.filter(l=>!l.audio&&!l.group);
  if(!visuals.length)throw Error('没有可编辑画面');
  const required=files.filter(f=>f.required).map(f=>f.path);
  if(required.length)scene.requiredAssets=required;
  if(!isolated)checkDeliveryScene(scene,{});
  const timed=scene.objects.some(l=>!l.audio&&(l.from>0||l.to<scene.timing.duration||l.keys?.length>1||l.effects?.length||l.animation||l.component==='Video'||program.components?.some(c=>c.name===l.component)));
  const needsMotion=[brief,...(intent?.user?.revisions??[])].reduce((prior,message)=>{
    const text=cleanBrief(message??'');
    const staticOutput=/(?:海报|静帧|插画|静物|单图|一张|poster|illustration|still image|animation style)/i.test(text);
    const still=/(?:全片|只要|只需|仅做|做成|保持)?(?:静态(?:画面|海报|图片|示意图)|静止不动|不要动画|无动画|static (?:image|poster))/i.test(text);
    const positive=text.split(/[，,。；;！!\n]/).some(part=>
      !/(?:不要|不需要|无需|不用|取消|禁止|静态|静止|无动画|不动|\b(?:no|without|static|still)\b)/i.test(part)&&
      (!still&&/参考[^。]{0,24}玩法|演示玩法|玩法演示|游戏操作|gameplay\s+(?:demo|video)/i.test(part)||
      (!staticOutput||/动起来|播放|动效|动画视频/.test(part))&&
      /动画(?!风|感|主题|设计|艺术)|旋转(?:起来|[，。！\s]|$|\d)|旋出|飞入|弹跳|运动(?:起来|[，。！\s]|$)|\b(?:animate|animation|rotate|bounce)\b/i.test(part)));
    return positive||(!/(?:静态|静止|不要动画|取消动画|无动画|no animation|static)/i.test(text)&&prior);
  },false);
  const pendingMotion=needsMotion&&!timed?'需求包含动作，请添加可编辑关键帧或动画':undefined;
  if(pendingMotion&&!deferMotion)throw Error(pendingMotion);
  // A reference may accompany a perfectly valid video-only edit. A
  // specifically required original may itself be the user's desired clip.
  const referenceOnly=new Set(files.filter(f=>f.reference&&!f.required&&f.kind==='video').map(f=>f.path));
  if(needsMotion&&visuals.every(l=>l.component==='Video'&&referenceOnly.has(l.content?.asset?.default)))
    throw Error('成片只有参考视频，请使用创作素材或点名必用的原片');
  return {scene,metrics,subjects,needsMotion,...(pendingMotion?{pendingMotion}:{}),animated:motionSources(scene,program.components).tracks,assets:[...paths]};
}
