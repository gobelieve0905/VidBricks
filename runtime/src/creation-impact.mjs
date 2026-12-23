import {canvasRequest,cleanBrief,hypothetical,requirements,wholeVideoBrief} from './creation-requirements.mjs';
import {structureScope} from './creation-structure.mjs';
import {differences,same,patch,atPath} from '../../src/changes.mjs';
import {layerGraph,layerData,editLayers,layerFrame,frameSubset,sourceTime,sampleLayer} from '../../src/layers.mjs';
import {participants} from './track-events.mjs';
import {compress} from './bake.mjs';

const byId=list=>new Map((list??[]).map(row=>[row.id,row]));
const sceneOf=(doc,id)=>doc.manifest.compositions.find(c=>c.id===id);
const length=s=>s.duration??s.timing.duration;
const range=(s,n)=>({from:n?.from??0,to:n?.to??length(s)});
const fail=reason=>{throw Object.assign(Error('已保留原稿。'+reason),{scopeConflict:true});};
const number=s=>/^\d+$/.test(s)?Number(s):'零一二三四五六七八九十'.indexOf(s==='两'?'二':s);
const visual=[
  [/放大|缩小|大小|尺寸|宽高|宽度|高度|调[大小]|(?<!融合|合并)变[大小]|resize|larger|bigger|smaller/i,['size']],
  [/移动|位置|平移|移到|move|position/i,['pivot']],
  [/颜色|变色|改色|染色|color|tint/i,['props.tint','props.color','content.color']],
  [/素材|换图|换[^，,。；;\n]{1,80}的图(?!层)|图片|图像|asset|image/i,['content.asset']],
  [/效果|特效|effect/i,['effects']],[/入场动画|退场动画/i,['animation']],
  [/运动|轨迹|关键帧|[XY]轴|透明度|缩放|motion|keyframe/i,['keys']],
  [/文案|文字|text/i,['content.text','typography.basis']]
];

function sizeRequest(text){
  const direction=/放大|[调变]大|larger|bigger/i.test(text)?1:/缩小|[调变]小|smaller/i.test(text)?-1:0;
  const axis=/宽度/.test(text)?0:/高度/.test(text)?1:undefined;
  const amount=text.match(/(?:宽度|高度|尺寸|大小|宽高|放大|缩小|[调变][大小])\s*(?:调整|调|改|变|设)?\s*(到|为|成)?\s*(\d+(?:\.\d+)?)\s*([%％])?(?!\d|\s*(?:帧|秒|个))/);
  if(!amount){
    const percent=direction&&text.match(/(\d+(?:\.\d+)?)\s*[%％]/);
    return percent?{axis,direction,ratio:1+direction*Number(percent[1])/100}:{axis,direction};
  }
  const value=Number(amount[2]);
  if(!amount[3])return {axis,direction,value};
  if(!direction&&!amount[1])fail('请说明尺寸百分比是相对变化还是目标比例');
  return {axis,direction,ratio:amount[1]?value/100:1+direction*value/100};
}

// Editor duplicates have no source row of their own. Resolve their identity
// from the host's layer edits, without materializing a second source on save.
export function instanceScene(scene,values){
  if(!values)return scene;
  const base=byId(scene.objects),copies=[];
  for(const [id,edit] of Object.entries(layerData(scene,values).edits)){
    const source=base.get(edit.source);
    if(!base.has(id)&&source&&!edit.deleted)copies.push({...source,...edit,id,parentId:edit.parentId===null?undefined:edit.parentId??source.parentId});
  }
  return copies.length?{...scene,objects:[...scene.objects,...copies]}:scene;
}

// Only the host can derive a write scope. No proposal metadata is consulted.
export function requestScope(scene,request={},values){
  const {prompt='',newVideo}=request;
  if(typeof prompt!=='string'||newVideo)return singleScope(scene,request,values);
  if(!request.range&&canvasRequest(prompt,!!request.selection?.length)&&
    !/玩法重新想|重想玩法|全新玩法|重新设计玩法|另做一条|新创意|new gameplay/i.test(prompt))return {kind:'legacy'};
  if(!request.selection?.length&&!request.range&&wholeVideoBrief(prompt)&&
    !/玩法重新想|重想玩法|全新玩法|重新设计玩法|另做一条|新创意|new gameplay/i.test(prompt)){
    return {kind:'legacy'};
  }
  const clauses=cleanBrief(prompt).split(/[，,。；;\n]/).map(s=>s.trim()).filter(s=>s&&!/^(?:请\s*)?(?:不要|别|禁止|保持|保留|不改|勿|do not|keep)/i.test(s));
  const cancel=/(?:撤回|撤销|取消|不再修改|不用改)/;
  const local=s=>cancel.test(s)||visual.some(([re])=>re.test(s));
  if(clauses.length<2||!clauses.every(local)||/最后一次|融合|玩法|整场重做/.test(prompt))
    return singleScope(scene,request,values);
  let edits=[];
  const full={from:0,to:length(scene)};
  for(const [index,raw] of clauses.entries()){
    const undo=cancel.test(raw);
    const clause=undo?raw.replace(cancel,'').trim():raw;
    const all=undo&&!visual.some(([re])=>re.test(clause));
    const scope=singleScope(scene,{...request,prompt:clause+(all?' 尺寸':'')},values);
    if(scope.kind!=='visual')fail('请分别说明要调整的对象和属性');
    for(const edit of scope.edits??[scope]){
      const cut=edit.window??full;
      let matched=false;
      edits=edits.flatMap(old=>{
        const span=old.window??full;
        if(old.target!==edit.target||span.from>=cut.to||span.to<=cut.from)return [old];
        if(!all&&edit.size?.axis!==undefined&&old.size?.axis!==undefined&&edit.size.axis!==old.size.axis)return [old];
        const fields=all?[]:old.fields.filter(k=>!edit.fields.includes(k));
        if(fields.length===old.fields.length)return [old];
        matched=true;
        const keep=[];
        if(span.from<cut.from)keep.push({...old,window:{from:span.from,to:cut.from}});
        if(fields.length)keep.push({...old,fields,size:fields.includes('size')?old.size:undefined,
          window:{from:Math.max(span.from,cut.from),to:Math.min(span.to,cut.to)}});
        if(span.to>cut.to)keep.push({...old,window:{from:cut.to,to:span.to}});
        return keep;
      });
      if(undo&&!matched)fail('未找到可撤回的意见 '+edit.target);
      if(!undo)edits.push({...edit,index,raw});
      if(edits.length>120)fail('修改区间过多，请分批调整');
    }
  }
  if(!edits.length)fail('本轮意见已全部撤回');
  return visualScope(edits);
}

function visualScope(edits){
  if(edits.length===1)return edits[0];
  return {kind:'visual',ids:[...new Set(edits.map(e=>e.target))],edits};
}

function singleScope(scene,{prompt='',newVideo,frame,selection=[],range:window}={},values){
  scene=instanceScene(scene,values);
  if(typeof prompt!=='string'||!Array.isArray(selection))fail('要求或选区格式无效');
  const text=cleanBrief(prompt);
  const positive=text.split(/[，,。；;\n]/).filter(s=>!/^\s*(?:请\s*)?(?:不要|别|禁止|保持|保留|不改|勿|do not|keep)/i.test(s)).join(' ');
  if(newVideo||/玩法重新想|重想玩法|全新玩法|重新设计玩法|另做一条|新创意|new gameplay/i.test(positive))return {kind:'new'};
  if(scene.objects.length&&/更爽|爽一点|增强反馈|加强反馈|more satisfying|punchier/i.test(text)&&!/改.*(?:胜负|结局|玩法)/.test(text))
    return {kind:'feedback'};
  const events=(scene.timing?.events??[]).filter(e=>e.sources);
  const permanent=text.match(/^(?:请|把|让|改为|改成|这次|\s)*(?:从)?第\s*([一二两三四五六七八九十]|\d+)\s*关(?:起|开始|以后)(?:都|每次|改为|改成|用|要|是|\s)*([一二两三四五六七八九十]|\d+)\s*(?:个|颗|块|枚|件)?(?:同色)?[\p{L}]{0,16}(?:融合|合并|参与)[。！!\s]*$/u);
  if(permanent){
    const level=number(permanent[1]),count=number(permanent[2]);
    if(!Number.isSafeInteger(level)||level<1||count<2||count>512)fail('请检查起始关卡和参与数量');
    return {kind:'rule',level,count,...(permanent[0].includes('同色')?{sameTeam:true}:{})};
  }
  if(!permanent&&/第\s*[一二两三四五六七八九十\d]+\s*关(?:起|开始|以后).*融合/.test(text))fail('未明确授权永久规则修改，请单独说明起始关卡及融合数量');
  if(events.length&&/(永久|以后|从此|每次|规则改|每当|门槛|阈值|always|every time)/i.test(text))return {kind:'rule'};
  if(/^(?:请)?(?:整场|整个视频|全片)重做/.test(positive))return {kind:'new'};
  if(!positive.trim()&&/删除|删掉|移除|拆分|合并|移入|移出/.test(text))fail('未指定允许修改的内容，原对象与结构保持不变');
  if(events.length&&/最后一次|last (?:event|merge)/i.test(positive)){
    const [original,...revisions]=positive.includes('例外')?text.split('\n'):[text];
    const requested=requirements({prompt:original},revisions).findLast(r=>r.field==='sources'&&r.last);
    if(requested){
      if(!requested.value)fail('请说明最后一次例外应有几个参与对象');
      const last=events.filter(e=>e.result).sort((a,b)=>b.base-a.base);
      if(!last.length||last[1]?.base===last[0].base)fail('无法确定最后一次操作，请写明事件 ID');
      return {kind:'operation',event:last[0].id,count:requested.value};
    }
  }
  // Dimensions, time, rates and gain are never participant counts.
  const measured=positive.replace(/(?:\d+(?:\.\d+)?|[一二两三四五六七八九十]+)\s*(?:像素|毫秒|秒|分钟|帧|度|分贝|px|fps|ms|dB|[%％])/gi,' ');
  const count=measured.match(/(?:改(?:为|成)?|换成|让|只用|只要|仅用|只留|变成|只|用)\s*([0-9]+|[一二两三四五六七八九十])\s*(?:个|颗|只|件|条|枚|块|(?=[\p{L}]{1,12}(?:融合|合并|参与|$)))/u);
  if(hypothetical(text)&&events.length===1&&/what if/i.test(text)){
    const words='zero one two three four five six seven eight nine ten eleven twelve'.split(' ');
    const n=text.toLowerCase().split(/\W+/).find(token=>/^\d+$/.test(token)||words.includes(token));
    if(n)return {kind:'operation',event:events[0].id,count:words.includes(n)?words.indexOf(n):Number(n)};
  }
  if(events.length&&count&&!/(?:宽度|高度|宽高|大小|尺寸|像素|透明度|位置|时长|帧率)[^，。]{0,12}(?:改|调整)/.test(positive)&&!/改(?:为|成)?[^，。]{0,16}(?:色|大小|位置|尺寸|透明度|宽度|高度)/.test(positive)&&/这次|这一次|这回|本次|飞进|参与|融合|合并|改成|改为|改[一二两三四五六七八九十\d]/.test(positive)&&!positive.includes('第'+count[1]+'个')){
    const named=events.filter(e=>positive.split(/[^\w:-]+/).includes(e.id)||e.name&&positive.includes(e.name));
    const choices=named.length?named:events.length===1?events:events.filter(e=>e.base===frame);
    if(choices.length!==1)fail('无法定位唯一事件，请指定事件 ID 或将播放头移到事件帧');
    const total=number(count[1]);
    if(!Number.isSafeInteger(total)||total<1||total>scene.objects.length)fail('参与数量无效，请检查事件 '+choices[0].id);
    const appearance=[];
    for(const clause of text.split(/[，,。；;\n]/)){
      if(!/透明度|缩放/.test(clause)||/不要|不改|保持|保留|禁止|别/.test(clause))continue;
      const ids=scene.objects.filter(n=>clause.split(/[^\w:-]+/).includes(n.id));
      if(ids.length!==1)fail('请写明要调整外观的参与者 ID');
      for(const match of clause.matchAll(/(透明度|缩放)\s*(?:改为|改成|调整为|到|为)?\s*(\d+(?:\.\d+)?)\s*[%％]/g))
        appearance.push({id:ids[0].id,field:match[1]==='透明度'?'opacity':'scale',value:Number(match[2])});
    }
    return {kind:'operation',event:choices[0].id,count:total,...(appearance.length?{appearance}:{})};
  }
  const words=new Set(positive.match(/[a-zA-Z0-9][\w:-]*/g));
  const frames=positive.match(/第?\s*(\d+)\s*帧?\s*(?:到|至|[-–~])\s*第?\s*(\d+)\s*帧/);
  const single=!frames&&positive.match(/第\s*(\d+)\s*帧/);
  if(frames||single)window={from:Number((frames||single)[1]),to:Number(frames?.[2]??single[1])+1};
  if(window&&(!Number.isSafeInteger(window.from)||!Number.isSafeInteger(window.to)||window.from<0||window.from>=window.to||window.to>length(scene)))
    fail('帧区间越界或顺序错误，请核对起止帧');
  const ordinal=positive.replace(frames?.[0]??single?.[0]??'','').match(/第\s*(\d+)(?!\d|\s*(?:帧|秒|关|镜头|个镜头))/);
  let targets=scene.objects.filter(n=>words.has(n.id));
  if(!targets.length)targets=scene.objects.filter(n=>n.name?.length>=2&&positive.includes(n.name)&&n.name!==n.id);
  if(!targets.length&&ordinal)targets=scene.objects.filter(n=>n.id.match(/(?:^|[-_:])(\d+)$/)?.[1]===ordinal[1]);
  if(!targets.length&&!ordinal&&selection.length){
    targets=scene.objects.filter(n=>selection.includes(n.id));
    if(targets.length!==selection.length)fail('选区目标已变化，请重新选择');
  }
  const shot=text.match(/第\s*([一二三四五六七八九十]|\d+)\s*个?镜头?|shot\s*#?(\d+)/i);
  const fields=visual.filter(([re])=>re.test(positive)).flatMap(([,keys])=>keys);
  if(!window&&shot&&targets.length&&fields.length){
    const selected=scene.shots?.[number(shot[1]??shot[2])-1];
    if(!selected)fail('找不到指定镜头，请核对镜头编号');
    window={from:selected.from,to:selected.to};
  }
  const structure=structureScope(positive,targets,words,scene);
  if(structure&&window)fail('结构调整不能限定帧区间，请改用属性覆盖');
  if(structure)return structure;
  if(targets.length===1&&!fields.length&&/(?:只|仅|单独)\s*(?:改|修改|调整)/.test(positive))
    fail('已定位 '+targets[0].id+'，请说明要改的属性，如尺寸、位置或效果');
  const channels=[[/X轴|水平/i,'x'],[/Y轴|垂直/i,'y'],[/透明度/,'opacity'],[/缩放/,'scale']].filter(([re])=>re.test(positive)).map(([,k])=>k);
  if(targets.length&&fields.length){
    if(targets.length>1&&/分别|各自/.test(positive))fail('请分句写明每个目标的要求');
    return visualScope(targets.map(n=>({kind:'visual',target:n.id,fields,...(window?{window}:{}),...(channels.length?{channels}:{}),
      ...(fields.includes('size')?{size:sizeRequest(positive)}:{})})));
  }
  if(scene.objects.length&&fields.includes('size')){
    // Output dimensions in a creation brief do not identify a layer resize.
    const output=/(?:^|[，,。；;\s])(?:画布|视频|输出|成片)?尺寸\s*[:：]?\s*\d+\s*[×xX*]\s*\d+/;
    if(!ordinal&&!window&&!selection.length&&output.test(positive)&&
      !/只|仅|单独|局部|only/i.test(positive)&&!visual.some(([re,keys])=>keys.includes('size')&&re.test(positive.replace(output,'')))&&
      /时长|fps|画布|视频|成片|动画|制作|生成/i.test(positive))return {kind:'legacy'};
    // A named layer may exist only in an uncommitted conversation draft.
    if(!targets.length&&!selection.length&&/只|仅|单独|局部|only/i.test(positive)&&/[a-zA-Z]/.test(positive))return {kind:'draft'};
    fail('无法确定尺寸调整目标，请选中图层或写明图层 ID');
  }
  if(fields.length&&(ordinal||targets.length)&&/只|仅|单独|第\s*\d+|only/i.test(positive))
    fail('无法确定唯一目标，请选中一个图层或写明图层 ID');
  return {kind:'legacy'};
}

function classify(scope,id,path,event){
  const field=path.join('.');
  if(scope.kind==='visual'&&!event&&scope.target===id&&scope.fields.some(k=>field===k||field.startsWith(k+'.')))return 'direct';
  if(scope.kind==='operation'&&event&&id===scope.event&&field==='sources')return 'direct';
  return 'outside';
}
function protections(graph,id,field,channels){
  const n=graph.nodes.get(id);
  if(!n)return [];
  const types={size:['scale','structure'],pivot:['position'],keys:['position','scale','animation','style'],to:['timing'],from:['timing'],
    content:['asset','text','style'],effects:['animation','style'],parentId:['structure'],sources:['structure','timing']};
  const labels=field==='keys'&&channels?['animation',...channels.map(k=>k==='opacity'?'style':k==='scale'?'scale':'position')]:types[field]??['style'];
  return [n,...graph.ancestors(n)].filter(r=>r.disabled||r.removed||r.protect?.some(t=>labels.includes(t))).map(r=>r.id);
}
const active=(n,t)=>n&&n.cutIn<=t&&t<n.cutOut&&!n.removed;
function compareChildren(graph,next,values,source,entries){
  const children=graph.all.filter(n=>graph.ancestors(n).some(a=>a.id===source.id)||n.anchorId===source.id||n.source===source.id&&n.id!==source.id);
  if(!children.length)return;
  const ids=children.map(n=>n.id);
  graph=frameSubset(graph,ids);
  next=frameSubset(next,ids);
  if((source.to-source.from)*Math.max(graph.all.length,next.all.length)>400000)
    fail(source.id+' 的间接影响超过检查范围，请缩短片段或先拆分组件');
  const found=new Map();
  for(let f=source.from;f<source.to;f++){
    const before=layerFrame(graph,values,f).nodes,after=layerFrame(next,source.values,f).nodes;
    for(const n of children){
      const a=before.get(n.id),b=after.get(n.id);
      if(!active(n,f)&&!active(b,f))continue;
      const changed=['tr','visible','alpha','time','size','effects','content','props'].filter(k=>!same(a[k],b?.[k]));
      if(source.paths.includes('effects')&&graph.ancestors(n).some(p=>p.id===source.id))changed.push('inheritedEffects');
      if(!changed.length)continue;
      const last=found.get(n.id);
      if(last&&last.to===f&&same(last.fields,changed)){last.to++;continue;}
      const path=[...graph.ancestors(n)].reverse().map(r=>r.id);
      const via=path.includes(source.id)?path.slice(path.indexOf(source.id)):[source.id];
      const locked=[...new Set(source.paths.flatMap(key=>protections(graph,n.id,key)))];
      if(n.source===source.id&&n.id!==source.id&&!locked.length)
        fail(source.id+' 第 '+f+' 帧还会改变副本 '+n.id+'，请先拆分该实例或改用独立属性覆盖');
      const entry={id:n.id,path:['appearance'],fields:changed,via:[...via,n.id],from:f,to:f+1,
        kind:locked.length?'conflict':'linked',locked};
      entries.push(entry);found.set(n.id,entry);
    }
  }
}

// A report is pure data. In particular, inspecting a proposal cannot loosen
// any lock, attach drawings or change the incoming draft.
export function creationImpact(base,id,candidate,request,current=base){
  const scene=sceneOf(base,id),live=sceneOf(current,id);
  if(!scene||!live||candidate?.id!==id||!Array.isArray(candidate.objects))fail('合成版本无效 '+id);
  const scope=requestScope(scene,request,base.values);
  if(!scope.edits)return inspectScope(base,id,candidate,scope,current);
  const parts=scope.edits.map(edit=>inspectScope(base,id,candidate,edit,current));
  const entries=parts.flatMap(part=>part.entries.filter(e=>e.kind!=='outside'));
  for(const e of parts[0].entries)if(e.kind==='outside'&&!entries.some(d=>d.id===e.id&&same(d.path,e.path)))entries.push(e);
  return {scope,entries,shared:parts[0].shared,parts:parts.map(({scope,entries})=>({scope,entries:entries.filter(e=>e.kind!=='outside')}))};
}

function inspectScope(base,id,candidate,scope,current){
  const scene=sceneOf(base,id),live=sceneOf(current,id),entries=[];
  const graph=layerGraph(live,current.values),old=byId(scene.objects),incoming=byId(candidate.objects);
  if(incoming.size!==candidate.objects.length)fail('候选对象 ID 重复');
  const clocks=byId(scene.timing?.events),nextClocks=byId(candidate.timing?.events);
  const event=clocks.get(scope.event),proposed=nextClocks.get(scope.event);
  const left=event?.sources??[],right=proposed?.sources??[];
  const changed=new Set([...left.filter(k=>!right.includes(k)),...right.filter(k=>!left.includes(k))]);
  const liveRows=byId(live.objects);
  if(scope.kind==='visual'&&!old.has(scope.target)){
    old.set(scope.target,byId(instanceScene(scene,base.values).objects).get(scope.target));
    liveRows.set(scope.target,byId(instanceScene(live,current.values).objects).get(scope.target));
  }
  const target=old.get(scope.target),replacement=incoming.get(scope.target);
  if(scope.kind==='visual'&&(!replacement||target.component!==replacement.component||target.audio!==replacement.audio||
    target.group!==replacement.group||target.family!==replacement.family||target.role!==replacement.role||
    target.name!==replacement.name))
    fail(scope.target+' 对象缺失或同 ID 含义变化，不能转移手工精修');
  const compare=(before,after,now,isEvent)=>{
    for(const key of new Set([...before.keys(),...after.keys()])){
      const a=before.get(key),b=after.get(key),c=now.get(key);
      const interval=isEvent?{from:a?.base??b.base,to:(a?.base??b.base)+1}:range(scene,a??b);
      if(!a||!b){
        entries.push({id:key,path:[a?'delete':'add'],event:isEvent,kind:'outside',...interval});continue;
      }
      const measured=!isEvent&&scope.kind==='visual'&&key===scope.target&&scope.fields.includes('size')?
        layerData(scene,effective(scene,base.values,scope.window?.from??0)).edits[key]?.size:undefined;
      for(const diff of differences(measured?{...a,size:measured}:a,b)){
        const {path}=diff;
        let kind=classify(scope,key,path,isEvent),via;
        if(kind==='direct'&&path[0]==='size'&&scope.size?.axis!==undefined){
          if(!Array.isArray(diff.value)||diff.value.length!==2||!diff.before)fail(key+' 尺寸无效');
          diff.value=diff.before.map((v,i)=>i===scope.size.axis?diff.value[i]:v);
          if(same(diff.value,diff.before))continue;
        }
        if(!isEvent&&changed.has(key)&&['keys','to'].includes(path[0])){
          kind='linked';via=[scope.event,'sources',key];
        }
        const item={...diff,id:key,kind,event:isEvent,...interval,...(kind==='direct'?scope.window:{}),...(via?{via}:{})};
        if(kind!=='outside'){
          const locked=(isEvent?[...changed]:[key]).flatMap(k=>protections(graph,k,path[0],scope.channels));
          if(locked.length){item.locked=locked;item.kind='conflict';}
          if(!c||!same(atPath(c,path),atPath(a,path))||!isEvent&&
            !same(layerData(scene,base.values).edits[key]?.[path[0]],layerData(live,current.values).edits[key]?.[path[0]]))
            item.kind='conflict';
        }
        entries.push(item);
      }
    }
  };
  compare(old,incoming,liveRows,false);
  compare(clocks,nextClocks,byId(live.timing?.events),true);
  const prior=scene.objects.filter(n=>incoming.has(n.id)),retained=new Set(prior.map(n=>n.id));
  const order=candidate.objects.filter(n=>retained.has(n.id));
  order.forEach((n,i)=>{if(prior[i]?.id!==n.id)entries.push({kind:'outside',id:n.id,path:['order'],before:prior.indexOf(old.get(n.id)),value:i,...range(scene,n)});});
  for(const key of ['effectDefinitions','shots','regions','trackIds','width','height','fps','layerVersion','animationVersion'])
    if(!same(scene[key],candidate[key]))entries.push({kind:'outside',id,path:[key],before:scene[key],value:candidate[key],...range(scene)});
  if(target&&entries.some(e=>e.kind==='direct')&&!entries.some(e=>e.kind==='conflict')){
    const direct=entries.filter(e=>e.kind==='direct');
    const trial=applyImpact(base,id,candidate,{scope,entries:direct});
    const result=sceneOf(trial,id);
    for(const span of spans(scene,scope.window)){
      const before=effective(scene,base.values,span.from),after=effective(result,trial.values,span.from);
      const a=layerGraph(scene,before),b=layerGraph(result,after);
      const paths=direct.map(e=>e.path[0]);
      for(const field of paths){
        const locked=protections(a,scope.target,field,scope.channels);
        if(locked.length)entries.push({...span,id:scope.target,path:[field],kind:'conflict',locked});
      }
      compareChildren(a,b,before,{...span,id:scope.target,values:after,paths},entries);
    }
  }
  const shared=[];
  for(const entry of entries.filter(e=>e.path[0]==='effectDefinitions')){
    const a=byId(entry.before),b=byId(entry.value);
    const changed=new Set([...a.keys(),...b.keys()].filter(k=>!same(a.get(k),b.get(k))));
    for(const s of base.manifest.compositions)for(const n of layerGraph(s,base.values).all)
      if(n.effects?.some(f=>changed.has(f.id)||changed.has(f.id?.replace(/^vb-/,''))))shared.push({composition:s.id,id:n.id,path:entry.path});
  }
  for(const key of ['component','family']){
    const names=new Set(entries.filter(e=>e.path[0]===key).flatMap(e=>[e.before,e.value]).filter(Boolean));
    if(!names.size)continue;
    for(const s of base.manifest.compositions)for(const n of layerGraph(s,base.values).all)
      if(names.has(n[key]))shared.push({composition:s.id,id:n.id,path:[key,n[key]]});
  }
  return {scope,entries,shared};
}

function participantKeys(row,n,scope,values,budget){
  const allowed=scope.appearance?.filter(a=>a.id===row.id)??[];
  const preserve=['scale','opacity'].filter(k=>!allowed.some(a=>a.field===k));
  if((budget.left-=n.to-n.from)<0)fail('事件调整超出采样范围，请缩短区间');
  const samples=[];
  let unchanged=true;
  for(let f=n.from;f<n.to;f++){
    const before=sampleLayer(row,values,f,f),after=sampleLayer(n,values,f,f);
    for(const {field,value} of allowed)if(Math.abs(after[field]-value)>1e-7)
      fail(row.id+' 第 '+f+' 帧 '+field+' 与要求不符');
    const pose={f,x:after.x,y:after.y,scale:after.scale,opacity:after.opacity,ease:'linear'};
    for(const k of preserve){
      if(before[k]!==after[k])unchanged=false;
      pose[k]=before[k];
    }
    samples.push(pose);
  }
  if(unchanged)return structuredClone(n.keys);
  if(samples.every(s=>preserve.every(k=>s[k]===samples[0][k])))
    return n.keys.map(k=>({...k,...Object.fromEntries(preserve.map(field=>[field,samples[0][field]]))}));
  return compress(samples,new Set(n.keys.map(k=>k.f)),1e-8).keys;
}

function eventEdit(scene,proposal,scope,values){
  const before=byId(scene.timing.events).get(scope.event),after=byId(proposal.timing?.events).get(scope.event);
  const at=before.base;
  if(!after||!Array.isArray(after.sources)||after.sources.length!==scope.count||new Set(after.sources).size!==scope.count)
    fail(scope.event+' 第 '+at+' 帧需有 '+scope.count+' 个不同来源，请仅重排这次操作');
  for(const k of ['base','after','offset','result','targets'])if(!same(before[k],after[k]))
    fail(scope.event+' 第 '+at+' 帧的结果、时间、声音或效果发生变化，请保持其他绑定');
  const old=byId(scene.objects),incoming=byId(proposal.objects);
  const removed=before.sources.filter(k=>!after.sources.includes(k)),added=after.sources.filter(k=>!before.sources.includes(k));
  if(!removed.length&&!added.length)fail(scope.event+' 已有相同来源，本次没有参与数量变化');
  if(removed.length&&added.length)fail(scope.event+' 同时替换了其他来源，请只增减指定数量');
  const participantsChanged=new Set([...removed,...added]);
  if(scope.appearance?.some(a=>!participantsChanged.has(a.id)))fail('请单独调整其他对象的外观');
  const budget={left:120000};
  const graph=layerGraph(scene,values);
  const objects=scene.objects.map(row=>{
    const key=row.id;
    if(!participantsChanged.has(key))return row;
    const n=incoming.get(key),instance=graph.nodes.get(key);
    if(!n||n.component!==row.component||n.parentId!==row.parentId||n.from!==row.from||n.family!==row.family||
      n.name!==row.name||n.role!==row.role||!same(n.content?.asset?.default,row.content?.asset?.default))
      fail(key+' 第 '+at+' 帧去向或身份不明确，请保留独立对象及其素材');
    if(scene.trackState?.detached?.includes(key)||scene.trackState?.masks?.[key]||layerData(scene,values).edits[key]?.keys||
      instance.offset||instance.in!==undefined||instance.out!==undefined)
      fail(key+' 第 '+at+' 帧有独立轨道、手工时间或关键帧，请保留该轨道并调整其他参与者');
    if(scene.timing.events.some(e=>e!==before&&e.sources&&participants(e).includes(key))&&
      (n.to!==row.to||!same(n.keys,row.keys)))fail(key+' 还参与其他事件，请隔离本次运动片段');
    if(removed.includes(key)&&n.to<length(scene)&&!scene.timing.events.some(e=>e.base===n.to&&e.sources?.includes(key)&&e!==before))fail(key+' 第 '+at+' 帧仍然消失，请为未参与对象保留后续轨道');
    if(added.includes(key)&&before.result&&before.sources.every(k=>old.get(k).to===at)&&n.to!==at)
      fail(key+' 第 '+at+' 帧应交接给结果 '+before.result);
    if(!Number.isSafeInteger(n.to)||n.to>length(scene)||!n.keys?.length||n.keys.some(k=>k.f<n.from||k.f>=n.to))fail(key+' 第 '+at+' 帧轨迹无效');
    return {...row,to:n.to,keys:participantKeys(row,n,scope,values,budget)};
  });
  const events=scene.timing.events.map(e=>e===before?{...e,sources:[...after.sources]}:e);
  const next={...scene,objects,timing:{...scene.timing,events}};
  const nextGraph=layerGraph(next,values),frame=f=>layerFrame(nextGraph,values,f).nodes;
  const now=frame(at),prior=frame(Math.max(0,at-1));
  for(const k of removed)if(!now.get(k)?.visible)fail(k+' 第 '+at+' 帧不可见，请保留未参与对象');
  for(const k of after.sources)if(!scene.trackIds.includes(k)||!prior.get(k)?.visible)fail(k+' 第 '+at+' 帧缺少有效来源');
  for(const k of [before.result,...before.targets??[]].filter(Boolean)){
    const n=nextGraph.nodes.get(k);
    if(!n||n.removed||n.cutIn!==at||n.cutOut<=at)fail(k+' 第 '+at+' 帧结果或音画联动失效');
  }
  return next;
}

export function applyImpact(doc,id,candidate,impact){
  if(impact.parts)return impact.parts.reduce((next,part)=>{
    // Size arrays are atomic in storage. Preserve a sibling axis already merged.
    const {target,size,window}=part.scope;
    if(size?.axis===undefined)return applyImpact(next,id,candidate,part);
    const s=sceneOf(next,id),active=effective(s,next.values,window?.from??0);
    const prior=layerGraph(s,active).nodes.get(target)?.size;
    const entries=part.entries.map(e=>e.kind==='direct'&&e.path[0]==='size'&&prior?
      {...e,value:prior.map((v,i)=>i===size.axis?e.value[i]:v)}:e);
    return applyImpact(next,id,candidate,{scope:part.scope,entries});
  },doc);
  const {scope,entries}=impact,scene=sceneOf(doc,id);
  const conflicts=entries.filter(e=>e.kind==='conflict');
  if(conflicts.length)fail(conflicts.map(e=>(e.via??[e.id]).join(' → ')+' 第 '+e.from+' 帧 '+e.path.join('.')+
    (e.locked?.length?' 已锁定或受保护 '+e.locked.join('、'):' 本地已修改')).join('\n'));
  let next,values=doc.values;
  if(scope.kind==='operation')next=eventEdit(scene,candidate,scope,values);
  else{
    const direct=entries.filter(e=>e.kind==='direct'),target=scope.target;
    const old=byId(instanceScene(scene,values).objects).get(target);
    if(!direct.length)fail(target+' 没有要求范围内的有效变化，请仅修改 '+scope.fields.join('、'));
    const n=patch(old,direct);
    if(scope.size)for(const {from} of spans(scene,scope.window)){
      const {axis,direction,value,ratio}=scope.size;
      const size=layerData(scene,effective(scene,values,from)).edits[target]?.size??old.size;
      if(!size||!Array.isArray(n.size)||n.size.length!==2||same(n.size,size)||
        n.size.some((v,i)=>{
          if(!Number.isFinite(v)||v<=0)return true;
          if(axis!==undefined&&axis!==i)return v!==size[i];
          const expected=ratio===undefined?value:size[i]*ratio;
          return (v-size[i])*direction<0||expected!==undefined&&Math.abs(v-expected)>1e-6;
        }))fail(target+' 第 '+from+' 帧尺寸与要求不符，请核对宽高、数值或比例');
    }
    const graph=layerGraph(scene,values),node=graph.nodes.get(target);
    const instance=node.source!==target||graph.all.some(r=>r.source===target&&r.id!==target);
    const limited=scope.window||scene.regions?.length;
    if(scope.window&&(node.cutOut<=scope.window.from||node.cutIn>=scope.window.to))fail(target+' 在指定区间不可见');
    if(limited){
      const regions=[...scene.regions??[]];
      for(const span of spans(scene,scope.window)){
        const active=effective(scene,values,span.from);
        const local=overlay(scene,active,n,direct,scope,true);
        const changes=differences(active,local);
        if(changes.length)regions.push({...span,changes});
      }
      if(regions.length>120)fail('区间超过 120 段，请先合并已有区间');
      if(regions.length===(scene.regions?.length??0))fail(target+' 在目标区间没有有效变化');
      next={...scene,regions};
    }else{
      values=overlay(scene,values,n,direct,scope,instance);
      const keepKeys=scope.channels||scene.trackState?.origin||scene.trackState?.detached?.includes(target)||scene.trackState?.masks?.[target];
      const row=instance?old:keepKeys&&direct.some(e=>e.path[0]==='keys')?{...n,keys:old.keys}:n;
      next={...scene,objects:scene.objects.map(r=>r.id===target?row:r)};
    }
  }
  layerGraph(next,values);
  return {values,manifest:{...doc.manifest,compositions:doc.manifest.compositions.map(s=>s.id===id?next:s)}};
}

function effective(scene,values,f){
  for(const r of scene.regions??[])if(f>=r.from&&f<r.to)values=patch(values,r.changes);
  return values;
}
function spans(scene,{from=0,to=length(scene)}={}){
  const cuts=[...new Set([from,to,...(scene.regions??[]).flatMap(r=>[r.from,r.to])])].filter(f=>f>=from&&f<=to).sort((a,b)=>a-b);
  return cuts.slice(1).map((to,i)=>({from:cuts[i],to}));
}
function overlay(scene,values,n,direct,scope,local){
  const id=n.id,data=layerData(scene,values),manual=data.edits[id]??{};
  const edit={},content={};
  for(const {path:[key,field]} of direct){
    if(key==='content'){
      const value=field==='asset'?n.content.asset.default:n.content[field];
      if(local&&field==='asset'&&!byId(instanceScene(scene,values).objects).get(id).content.asset.options.some(o=>o.path===value))
        fail(id+' 未提供该实例可用的素材选项');
      if(local||Object.hasOwn(values.content?.[id]??{},field))content[field]=value;
    }else if(key==='props'){
      if(local||manual.props?.[field]!==undefined||data.components[n.family??n.component]?.[field]!==undefined)
        edit.props={...manual.props,...edit.props,[field]:n.props[field]};
    }else if(key==='keys'){
      if(!n.keys?.length)fail(id+' 缺少有效关键帧');
      if(scope.channels){
        const old=layerGraph(scene,values).nodes.get(id);
        const lo=sourceTime(old,old.cutIn),hi=sourceTime(old,old.cutOut-1);
        if(old.clock?.mode==='loop'||!Number.isSafeInteger(lo)||!Number.isSafeInteger(hi)||hi<lo||(hi-lo+1)*(1+(scene.regions?.length??0))>120000)
          fail(id+' 轨道过长或循环，请缩短区间');
        edit.keys=[];
        for(let f=lo;f<=hi;f++){
          const {x,y,scale,opacity}=sampleLayer(old,values,f,f),pose={f,x,y,scale,opacity,ease:'linear'};
          const incoming=sampleLayer(n,values,f,f);
          for(const channel of scope.channels)pose[channel]=incoming[channel];
          edit.keys.push(pose);
        }
      }else if(local||manual.keys||scene.trackState?.origin||scene.trackState?.detached?.includes(id)||scene.trackState?.masks?.[id])edit.keys=n.keys;
    }else if(local||manual[key]!==undefined)edit[key]=n[key];
  }
  if(Object.keys(content).length)values={...values,content:{...values.content,[id]:{...values.content?.[id],...content}}};
  return Object.keys(edit).length?editLayers(scene,values,{[id]:edit}):values;
}

export function changedLayers(base,next,id){
  const left=sceneOf(base,id),right=sceneOf(next,id);
  const a=layerGraph(left,base.values).nodes,b=layerGraph(right,next.values).nodes;
  return [...new Set([...a.keys(),...b.keys()])].filter(key=>!same(a.get(key),b.get(key))||
    ['content','positions','scales','scalesX','scalesY'].some(field=>!same(base.values[field]?.[key],next.values[field]?.[key])));
}
