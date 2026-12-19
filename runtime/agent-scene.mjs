import {creationDefaults} from './creation-defaults.mjs';
import {temporary,placeholder,checkDeliveryScene} from './src/delivery-check.mjs';
import {materialize} from './src/rule-engine.mjs';
import {motionTools} from './src/motion-tools.mjs';
import {objectTracks} from './object-tracks.mjs';
import {importPart} from './src/editor/custom-parts.mjs';
import {checkEffect,templates} from './src/effects.mjs';
import {parseExpression} from '@babel/parser';
import {layerGraph,validateLayers,sampleLayer} from '../src/layers.mjs';
import {layerFor} from './src/insert.mjs';

// Interpret a small arithmetic grammar. No property access, JS execution or project imports.
const math=new Map(['sin','cos','abs','min','max','sqrt','pow','floor','ceil','round'].map(k=>[k,Math[k]]));
for(const entry of Object.entries(motionTools))math.set(...entry);
const operators={'+':(a,b)=>a+b,'-':(a,b)=>a-b,'*':(a,b)=>a*b,'/':(a,b)=>a/b,'%':(a,b)=>a%b};
function formula(source){
  if(Number.isFinite(source))return ()=>source;
  if(typeof source!=='string'||source.length>240)throw Error('运动表达式必须为数字或短算式');
  function compile(n){
    if(n.type==='NumericLiteral')return ()=>n.value;
    if(n.type==='Identifier'&&['t','i','pi','w','h'].includes(n.name))return env=>env[n.name];
    if(n.type==='UnaryExpression'&&['+','-'].includes(n.operator)){
      const operand=compile(n.argument);
      return env=>n.operator==='-'?-operand(env):operand(env);
    }
    if(n.type==='BinaryExpression'&&Object.hasOwn(operators,n.operator)){
      const left=compile(n.left),right=compile(n.right);
      return env=>operators[n.operator](left(env),right(env));
    }
    if(n.type==='CallExpression'&&n.callee.type==='Identifier'&&['objectX','objectY'].includes(n.callee.name)){
      const [ref,at]=n.arguments;
      if(n.arguments.length!==2||ref.type!=='StringLiteral')throw Error('对象查询需要 ID 字符串及绝对帧');
      const frame=compile(at),axis=n.callee.name==='objectX'?0:1;
      return env=>{
        const row=env.rows.get(ref.value),f=frame(env);
        if(!row||row.audio||!Number.isSafeInteger(f)||f<row.from||f>=row.to)
          throw Error('无法查询 '+ref.value+' 第 '+f+' 帧，请引用前面已定义的有效画面层');
        return row.pivot[axis]+sampleLayer(row,{},f,f)[axis?'y':'x'];
      };
    }
    if(n.type==='CallExpression'&&n.callee.type==='Identifier'&&math.has(n.callee.name)){
      const args=n.arguments.map(compile);
      return env=>math.get(n.callee.name)(...args.map(f=>f(env)));
    }
    throw Error('运动表达式仅支持四则运算、取余、数学函数及 t i pi w h');
  }
  const fn=compile(parseExpression(source));
  return env=>{
    const value=fn(env);
    if(!Number.isFinite(value))throw Error('运动表达式结果无效 '+source);
    return Math.round(value*1000)/1000;
  };
}
const defaults={x:0,y:0,scale:100,opacity:100,ease:'smooth'};
function expand(row,scene,files,i,rows){
  const {width:w,height:h,timing:{duration}}=scene,env={w,h,i,rows,pi:Math.PI,t:0};
  const num=n=>formula(n)(env);
  const token=s=>s?.replaceAll('{i}',String(i));
  const {kind,motion,keys}=row,id=token(row.id),name=token(row.name)??id;
  if(!id||!name)throw Error('每层需独立 id 和名称');
  const from=num(row.from??0),to=num(row.to??duration);
  if(!Number.isInteger(from)||!Number.isInteger(to)||from<0||to>duration||from>=to)
    throw Error(id+' 图层起止帧越界，结束帧应 ≤ '+duration);
  const pivot=(row.pivot??[w/2,h/2]).map(num);
  const component=kind==='group'?'Group':row.component;
  if(row.paths!==undefined&&(!Array.isArray(row.paths)||!row.paths.length||row.paths.some(p=>typeof p!=='string')))
    throw Error(id+' 的 paths 应为非空素材路径数组');
  if(row.paths&&row.path!=null)throw Error(id+' 请只使用 path 或 paths 中的一种');
  if(component&&(row.path!=null||row.paths))
    throw Error(id+' 的 path/paths 只适用于原生素材层，请改用 kind:image、video 或 audio，组件使用 content.asset');
  const source=row.paths?row.paths[i%row.paths.length]:row.path;
  const file=files.get(token(source));
  const layer=component?{id,name,component,pivot,from,to,...(component==='Group'?{group:true}:{}),
    ...(row.audio||['Music','AgentSfx'].includes(component)?{audio:true}:{scalable:true})}:
    layerFor(scene,{id,name,kind,pivot,frame:from,to,file,text:token(row.text)});
  if(row.paths){
    if(!layer.content?.asset)throw Error(id+' 的 paths 仅适用于原生素材层');
    // Keep siblings available in the inspector without changing any other instance.
    layer.content.asset.options=[...new Set(row.paths.map(token))].map(path=>{
      const option=files.get(path);
      if(option?.kind!==kind)throw Error(id+' 素材类型不符或未选中 '+path);
      return {name:option.name||path.split('/').pop(),path};
    });
  }
  if(row.size)layer.size=row.size.map(num);
  for(const k of ['parentId','family','link','anchor','sync','role'])if(row[k]!=null)layer[k]=token(row[k]);
  for(const k of ['props','content','animation','related','typography','timeMode','ranges','font','batch'])
    if(row[k]!=null){
      const value=structuredClone(row[k]);
      layer[k]=layer[k]&&['props','content'].includes(k)?{...layer[k],...value}:value;
    }
  if(kind==='text'){
    const text=layer.content.text;
    if(row.color)layer.content.color=row.color;
    const [width,height]=layer.size;
    const fontSize=row.fontSize??Math.max(4,Math.floor(Math.min(height*.76,width/Math.max(1,[...text].length),1024)));
    layer.typography??={basis:text,style:{fontSize},runs:[]};
  }
  if(layer.content?.asset){
    const {options,kind,default:source}=layer.content.asset;
    if(!kind||files.get(source)?.kind!==kind||!Array.isArray(options)||!options.some(opt=>opt?.path===source)||
      options.some(opt=>files.get(opt?.path)?.kind!==kind))
      throw Error(id+' 使用了未选中的素材 '+source);
  }
  if(keys)layer.keys=keys.map(key=>({...defaults,...key}));
  if(motion){
    if(keys)throw Error(id+' 请只用 keys 或 motion 中的一种');
    const steps=Math.min(motion.steps??32,to-from-1);
    if(!Number.isInteger(steps)||steps<1||steps>360)throw Error(id+' 运动采样需 1–360 步，至少 2 帧');
    const fields=['x','y','scale','opacity'].map(k=>[k,formula(motion[k]??defaults[k])]);
    layer.keys=Array.from({length:steps+1},(_,j)=>{
      const t=j/steps;
      return {f:from+Math.round((to-from-1)*t),ease:'linear',...Object.fromEntries(fields.map(([k,fn])=>[k,fn({...env,t})]))};
    });
  }
  if(layer.keys?.some(k=>k.f<from||k.f>=to))throw Error(id+' 关键帧应在图层时间范围内，结束帧不含在内');
  if(layer.keys||layer.typography)validateLayers({[scene.id]:{components:{},edits:{[id]:{
    ...(layer.keys?{keys:layer.keys}:{}),...(layer.typography?{typography:layer.typography}:{})}}}});
  return layer;
}

// A reusable part expands into an ordinary group and individually editable children.
// Each instance has independent ids and relative offsets from the group centre.
function instanceChildren(row,group,parts){
  if(!row.part)return [];
  const children=parts?.[row.part];
  if(!Array.isArray(children)||!children.length||children.length>100)throw Error('请定义组件 '+row.part);
  return children.map(child=>{
    if(!child.id||child.part||child.repeat||child.parentId)throw Error('组件内使用独立的非嵌套图层 '+row.part);
    const [x,y]=child.offset??[0,0];
    const override=row.overrides?.[child.id]??{};
    const item={...child,...override};
    if(override.paths)delete item.path;
    else if(override.path)delete item.paths;
    return {...item,id:group.id+':'+child.id,parentId:group.id,
      family:row.part+':'+child.id,pivot:[group.pivot[0]+x,group.pivot[1]+y],
      from:child.from??group.from,to:child.to??group.to};
  });
}
// Validate actual editor nodes, not the number of elements drawn inside JSX.
// A prefix addresses instance roots, excluding their namespaced children.
function checkInstances(scene,sets,repeated,expected){
  if(!Array.isArray(sets)||sets.length>200)throw Error('editableSets 应为独立实例集合数组');
  const graph=layerGraph(scene,{});
  const visible=new Set(),paths=new Set();
  for(const n of graph.all){
    if(n.group||n.invisible||n.cutIn>=n.cutOut||n.disabled)continue;
    const parents=graph.ancestors(n);
    if(!n.audio&&[n,...parents].some(node=>node.keys?.length&&node.keys.every(k=>k.opacity===0)))continue;
    if(n.content?.asset?.default)paths.add(n.content.asset.default);
    if(n.audio)continue;
    visible.add(n.id);
    for(const parent of parents)visible.add(parent.id);
  }
  const subjects=new Set(scene.trackIds??[]);
  if(subjects.size&&[...subjects].some(id=>!visible.has(id)||graph.ancestors(graph.nodes.get(id)).some(n=>subjects.has(n.id))))
    throw Error('模拟主体必须绑定可见且互不嵌套的独立图层');
  for(const set of [...repeated,...sets]){
    if(!set||!Number.isInteger(set.count)||set.count<2||set.count>2000)throw Error('重复主体的 count 应为实际实例数，至少 2');
    let ids=set.ids;
    if(typeof set.prefix==='string'&&set.prefix){
      const matches=n=>n.id.startsWith(set.prefix);
      ids=graph.all.filter(n=>matches(n)&&!graph.ancestors(n).some(matches)).map(n=>n.id);
    }
    const unique=new Set(Array.isArray(ids)?ids:[]);
    if(!Array.isArray(ids)||ids.length!==set.count||unique.size!==set.count||
      ids.some(id=>!visible.has(id)||graph.ancestors(graph.nodes.get(id)).some(p=>unique.has(p.id))))
      throw Error((set.name||'重复主体')+' 需要 '+set.count+' 个互不嵌套、可独立编辑的图层或组，请用 parts + repeat 拆分，不能在一个组件内部绘制所有实例');
    for(const id of ids)subjects.add(id);
  }
  const results=new Set(scene.timing.events.map(e=>e.result).filter(Boolean));
  const independent=[...subjects].filter(id=>!results.has(id)&&!graph.ancestors(graph.nodes.get(id)).some(n=>subjects.has(n.id)));
  if(expected!==undefined&&(!Number.isSafeInteger(expected)||expected<1||expected>2000||independent.length<expected))
    throw Error('用户要求 '+expected+' 个可编辑主体，仅绑定 '+independent.length+' 个，请补全 editableSets 或 simulation 并绑定独立图层，禁止整屏代绘');
  return {paths,subjects:[...subjects]};
}
export function compileScene(program,{id,settings,files,brief,expectedSubjects,replayCache,intent},portable=[]){
  if(!program||typeof program!=='object'||program.events!==undefined&&!Array.isArray(program.events))throw Error('请提供有效的场景对象和 events 数组');
  program=creationDefaults(program,{settings,files});
  const metrics=program.playback?{}:undefined;
  const isolated=intent?.user?.previewOnly===true;
  if(!isolated&&temporary(program))throw Error('请先完成正式画面，原型或占位方案不能交付');
  const definitions=program.objects;
  program=materialize(program,settings.seconds*settings.fps,{cache:replayCache,stats:metrics});
  const tracked=program.simulation!==undefined;
  program=objectTracks(program,settings.seconds*settings.fps);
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
  const {width,height,fps,seconds}=settings,duration=seconds*fps;
  for(const [k,v] of Object.entries({width,height,fps,seconds,duration}))
    if(program[k]!=null&&program[k]!==v)throw Error('输出规格不符，'+k+' 必须为 '+v);
  const scene={id,layerVersion:1,animationVersion:1,layerEntry:'src/Stage.tsx',width,height,fps,
    timing:{duration,events:program.events??[]},objects:[],shots:[{name:program.name||id,from:0,to:duration}]};
  if(typeof scene.shots[0].name!=='string'||!Array.isArray(program.objects)||!program.objects.length)
    throw Error('请提交含 objects 的分层场景，不能只给广告分镜或文字说明');
  if(program.shots!==undefined){
    if(!Array.isArray(program.shots)||!program.shots.length||program.shots.length>48||
      program.shots.some((s,i)=>typeof s?.name!=='string'||!s.name.trim()||s.from!==(i?program.shots[i-1].to:0)||
      !Number.isSafeInteger(s.to)||s.from>=s.to)||program.shots.at(-1).to!==duration)
      throw Error('shots 请按顺序提供连续覆盖全片的 name、from、to 帧区间');
    scene.shots=program.shots.map(({name,from,to})=>({name,from,to}));
  }
  if(program.effectDefinitions?.length)scene.effectDefinitions=program.effectDefinitions.map(t=>resources.get(t.id).effect);
  if(program.references!=null&&(!Array.isArray(program.references)||program.references.length>12||
    program.references.some(r=>!r||typeof r.path!=='string'||!files.some(f=>f.path===r.path&&f.reference))))
    throw Error('references 应列出实际引用的素材路径');
  const assets=new Map(files.map(f=>[f.path,f]));
  for(const f of files.filter(f=>f.reference&&f.kind==='video')){
    const analysis=program.references?.find(r=>r.path===f.path);
    if(!['composition','motion','rhythm'].every(k=>typeof analysis?.[k]==='string'&&analysis[k].trim()))
      throw Error('需分析引用视频的构图、动作及节奏 '+f.path);
  }
  const rows=new Map();
  let total=0,bytes=0;
  function add(row,i){
    bytes+=Buffer.byteLength(JSON.stringify(row));
    if(bytes>4_000_000||scene.objects.length>=2000)throw Error('请精简重复图层数据，最多 2000 层');
    if(!isolated&&(temporary(row)||placeholder(row.text)||placeholder(row.content?.text)))
      throw Error('图层 '+row.id+' 仍为临时占位，请换成正式素材或实现');
    const layer=expand(row,scene,assets,i,rows);
    rows.set(layer.id,layer);
    if(row.effects){
      if(layer.audio||!Array.isArray(row.effects)||row.effects.length>32)throw Error('无效效果列表');
      layer.effects=row.effects.map(ref=>{
        const fx=resources.get(ref.id)?.effect;
        if(!fx)throw Error('未找到工程效果 '+ref.id);
        const params=ref.params??{};
        if(Object.keys(params).some(k=>!['duration','strength','loop','color','seed','count','delay','squash','cycles'].includes(k)))throw Error('效果参数不支持');
        return checkEffect({...fx,...params,delay:(params.delay??fx.delay)+i*(ref.stagger??0)});
      });
    }
    total+=layer.keys?.length??0;
    if(total>40000)throw Error('请减少运动采样点，总关键帧不超过 40000');
    scene.objects.push(layer);
    return layer;
  }
  const repeated=[];
  for(const row of program.objects){
    if(!row||typeof row.id!=='string')throw Error('每个对象需提供有效的图层 ID');
    const n=row.repeat??1;
    if(!Number.isInteger(n)||n<1||n>2000||n>1&&!row.id?.includes('{i}'))throw Error('repeat 需为 1–2000 的整数，重复层的 id 需含 {i}');
    const ids=[];
    for(let i=0;i<n;i++){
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
          {...item,files:deps},kind=>'vb-'+kind+'-'+layer.id+'-'+(++sequence));
        const children=doc.manifest.compositions[0].objects;
        const base=children.find(n=>n.id===root);
        const delta=base.pivot.map((v,k)=>layer.pivot[k]-v);
        for(const child of children){
          if(child===base)child.parentId=layer.id;
          child.pivot=child.pivot.map((v,k)=>v+delta[k]);
          const offset=doc.values.positions?.[child.id],scale=doc.values.scales?.[child.id];
          if(!child.keys&&(offset||scale))child.keys=[{f:0,x:offset?.[0]??0,y:offset?.[1]??0,scale:scale??100,opacity:child.opacity??100,ease:'linear'}];
          bytes+=Buffer.byteLength(JSON.stringify(child));
          if(bytes>4000000||scene.objects.length>=2000)throw Error('展开组件后超出合成限制');
          scene.objects.push(child);
        }
      }
      ids.push(layer.id);
      for(const child of instanceChildren(row,layer,program.parts))add(child,i);
    }
    if(n>1&&(row.part?program.parts[row.part].some(c=>c.kind!=='audio'&&!c.audio):row.kind!=='audio'&&row.kind!=='group'&&!row.audio))
      repeated.push({name:row.part,count:n,ids});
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
  const {paths,subjects}=checkInstances(scene,program.editableSets??[],repeated,expectedSubjects);
  const visuals=scene.objects.filter(l=>!l.audio&&!l.group);
  if(!visuals.length)throw Error('没有可编辑画面');
  const required=files.filter(f=>f.required).map(f=>f.path);
  if(required.length)scene.requiredAssets=required;
  if(!isolated)checkDeliveryScene(scene,{});
  const animated=scene.objects.filter(l=>!l.audio&&(l.keys?.length>1||l.effects?.length||l.animation||l.component==='Video'||program.components?.some(c=>c.name===l.component)));
  const needsMotion=/动画|旋转|旋出|点击|飞入|弹跳|运动|animation|rotate|bounce/i.test(brief);
  if(needsMotion&&!animated.length)throw Error('需求包含动作，请添加可编辑关键帧或动画');
  if(needsMotion&&files.some(f=>f.reference&&f.kind==='video')&&visuals.every(l=>l.component==='Video'))
    throw Error('请用独立图层实现动作，不能只有参考视频');
  return {scene,metrics,subjects,needsMotion,animated: animated.length,assets:[...paths]};
}
