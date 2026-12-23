import {layerFrame,layerGraph} from '../src/layers.mjs';
import {rangeValues} from './src/guard.mjs';
import {cleanBrief,gameplayRequest,staticBrief} from './src/creation-requirements.mjs';
import {hasOutput} from './src/delivery-check.mjs';

// A proof describes an observation of one render. It must not be copied into
// scene.json, inferred from the number of layers or supplied by the author.
export function gameplayOf(config){
  const requested=config.assertions?.gameplay??gameplayRequest(config.brief,...config.intent?.user?.revisions??[]);
  if(requested)return requested;
  if(config.casualAd&&!config.adEdit&&!staticBrief(config.brief))return {value:'ad',raw:'休闲游戏广告玩法'};
}

// A broad layering request can be met using ordinary editor layers without
// a simulation or an authored editableSets declaration.
export function layerRequestEvidence(config,scene,values){
  let raw;
  for(const message of [config.brief,...config.intent?.user?.revisions??[]]){
    for(const part of cleanBrief(message??'').split(/[，,。;；!！\n]/)){
      if(/(?:不必|不要|无需|不用).{0,5}分层|合并成一层|flatten\b/i.test(part)){raw=undefined;continue;}
      if(/分层(?:制作|创作|绘制|编辑|可编辑)|(?:所有图层|每个图层|每层|各层).{0,8}(?:独立|单独|可编辑)|editable layers|layered (?:project|video)/i.test(part))
        raw=part.trim();
    }
  }
  if(!raw)return;
  const graph=layerGraph(scene,values);
  const active=graph.all.filter(n=>!n.audio&&!n.group&&!n.invisible&&n.cutOut>n.cutIn&&hasOutput(n)
    &&graph.ancestors(n).every(hasOutput));
  return {raw,ids:active.filter(n=>!n.disabled).map(n=>n.id),locked:active.filter(n=>n.disabled).length};
}

export function unitWarnings(scene,values,ids,from=0){
  const groups=new Map(),selected=ids&&new Set(ids);
  for(const n of layerGraph(scene,rangeValues(scene,values,from)).all){
    if(selected&&!selected.has(n.id)||n.invisible||Math.max(n.cutIn,from)>=n.cutOut)continue;
    const peak=n.keys?.length?n.keys.reduce((p,k)=>Math.max(p,k.opacity),0):n.opacity;
    if(!(peak>0&&peak<=1))continue;
    const name=n.audio?'音量':'不透明度';
    if(!groups.has(name))groups.set(name,[]);
    groups.get(name).push({id:n.id,frame:Math.max(n.cutIn,from),value:peak});
  }
  return [...groups].map(([name,rows])=>{
    const {frame,id,value}=rows[0];
    return id+' 第 '+frame+' 帧起'+(rows.length>1?'等 '+rows.length+' 层':'')+'的'+name+'最大值不超过 1%。'+
      id+' 的 '+value+' 表示 '+value+'%（范围 0–100）。如需 '+Math.round(value*100)+'% 请写 '+Number((value*100).toFixed(4))+'，有意微弱可保留。';
  });
}

function changedState(a,b,clocks){
  if(!a.visible&&!b.visible)return;
  if(a.tr.pivot.some((x,i)=>x!==b.tr.pivot[i])||a.tr.angle!==b.tr.angle||a.tr.scale!==b.tr.scale)return 'pose';
  if(a.alpha!==b.alpha)return 'opacity';
  if(a.visible&&b.visible&&a.time!==b.time&&(b.effects?.length||b.component==='Video'||clocks.has(b.component)))return 'render';
}

// Correlate scene state with real sampled output. A cut to a score badge,
// audio/event timestamps or a global pixel difference alone supply no actor.
export function activity({scene,values,frames,differences,components,ids,allowTransitions=false}){
  const clocks=new Set(components?.map(c=>c.name));
  const graph=layerGraph(scene,values),selected=ids?.length?new Set(ids):undefined;
  const unknown=ids?.filter(id=>!graph.nodes.has(id)||graph.nodes.get(id).audio);
  if(unknown?.length)return {unknown};
  const targets=graph.all.filter(n=>!n.audio&&!n.group&&!n.invisible&&
    (selected?selected.has(n.id)||graph.ancestors(n).some(p=>selected.has(p.id)):n.component!=='Title'));
  const changes=[],actors=new Set();
  let prior;
  for(const [i,f] of frames.entries()){
    const active=rangeValues(scene,values,f);
    const current=layerFrame(active===values?graph:layerGraph(scene,active),active,f).nodes;
    if(differences[i]&&prior){
      const ids=[],kinds=new Set();
      for(const target of targets){
        const a=prior.get(target.id),b=current.get(target.id);
        if(!a||!b)continue;
        const state=changedState(a,b,clocks)??(selected&&a.visible!==b.visible?'lifetime':undefined);
        if(!state)continue;
        // Lighting the whole composition is not evidence of a changing
        // participant. This never prohibits a flash as an artistic choice.
        if(!allowTransitions&&state==='opacity'&&b.size&&b.size[0]*b.tr.scale>=scene.width&&b.size[1]*b.tr.scale>=scene.height)continue;
        kinds.add(state);
        actors.add(target.id);
        ids.push(target.id);
      }
      if(ids.length&&(allowTransitions||kinds.size>1||!kinds.has('lifetime')||ids.some(id=>prior.get(id).visible)&&ids.some(id=>current.get(id).visible)))
        changes.push({from:frames[i-1],to:f,actors:ids.length,ids:ids.slice(0,8),changes:[...kinds]});
    }
    prior=current;
  }
  return {changes,actors:[...actors]};
}

// Re-evaluate the original requirements every time, including the final
// host render. The caller supplies only receipts for this exact revision.
export function assessRequirements(report,verdict){
  const {validation}=report,items=[];
  const add=(kind,status,reason,fix,extra)=>items.push({kind,status,reason,fix,...extra});
  const {action}=validation;
  if(action){
    const sample=verdict?.evidence?.gameplay;
    const frames=Array.isArray(sample?.frames)?sample.frames:[];
    const observed=frames.every(f=>report.frames.includes(f)&&action.frames.includes(f));
    const finding=typeof sample?.finding==='string'?sample.finding.trim():'';
    const grounded=verdict?.pass===true&&sample?.pass===true&&finding&&observed&&action.confirmed;
    const extra={raw:action.raw,frames:action.frames};
    if(verdict?.pass===false||sample?.pass===false)add('gameplay','unverified','当前稿复核未通过。',
      '可根据复核意见调整后重新比对。',extra);
    else if(action.unseen?.length)add('gameplay','unverified','尚无当前玩法参考原片的连续画面证据。',
      '按需用 video_pick 查看操作与结果，再对照工作稿。',{...extra,sources:action.unseen});
    else if(action.unknown?.length)add('gameplay','unverified','所指主体在当前稿中不可用',
      '核对当前对象 ID 和版本。',{...extra,ids:action.unknown});
    else if(validation.missing.length||validation.samples?.some(s=>!s.cue&&s.readability==='indistinct'))
      add('gameplay','unverified','事件缺少可见结果或规则依据','核对来源、结果对象与事件时刻，检查遮挡和生效范围。',extra);
    else if(validation.gameplay==='passed'&&validation.evidence.some(e=>validation.samples.some(s=>s.id===e.event&&s.readability==='review')))
      add('gameplay','passed','已核实操作对象、规则与交接画面。',undefined,extra);
    else if(grounded)add('gameplay','passed','当前稿可见的主体变化与复核时段一致。',undefined,{...extra,finding:finding.slice(0,240)});
    else if(!action.changes.length)add('gameplay','unverified','抽检未发现主体的连续状态变化。计分或片尾切换不能单独证明操作成立。',
      '检查实际操作对象、位置、可见性和反馈。可自选动作时段和对象复核，支持视频、自绘与逐帧图层。',extra);
    else if(sample?.pass===true&&!observed)add('gameplay','unverified','引用的画面与本版有效时段或全幅观察记录不符。',
      '请从实际抽检或自选的本版全幅成片帧中引用画面，裁剪或独显可辅助检查。',extra);
    else if(sample?.pass===true&&!action.confirmed)add('gameplay','unverified','独显变化未在成片同一区域得到确认。',
      '检查遮挡、主体时段和变化幅度，可选择其他时刻或相关对象继续检查。',extra);
    else add('gameplay','unverified','已观察到画面变化，实际操作及结果仍待复核。',
      '对照操作和结果。可在 video_verify.review.evidence.gameplay 提交当前帧、可见事实及相关 ids。',extra);
  }
  if(validation.layering?.issue)add('editable','unverified',validation.layering.issue,
    '核对可编辑实例、所属组和遮挡，逐个主体提供独立图层或控件。',{raw:validation.layering.raw});
  else if(validation.instances?.length)add('editable','passed',validation.instances.length+' 个主体通过独立显示与位移检查。');
  if(validation.missing.length&&!action)add('rules','unverified',validation.missing.join(' · '),'核对事件、对象和有效时间。');
  if(validation.audio?.status==='unverified')add('audio','unverified',validation.audio.issues.join(' · '),'核对导出混音和用户的声音要求。');
  if(validation.motionUnverified)add('motion','unverified','抽检未见动作变化。','检查动画时段、遮挡和实际可见性。');
  const pending=items.filter(i=>i.status!=='passed');
  const status=pending.length?'unverified':'passed';
  const issues=pending.map(item=>item.reason+' '+item.fix);
  validation.requirements={status,items,issues};
  if(action&&pending.some(i=>i.kind==='gameplay'))report.review='可用 video_verify({review:{revision,pass,evidence:{gameplay:{frames,finding,pass,ids}}}}) 复核。frames 自选本版成片时刻，finding 描述实际发生的状态变化，ids 可选。';
  else delete report.review;
  return validation.requirements;
}
