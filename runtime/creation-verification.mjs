import {maxLayers} from './src/creation-limits.mjs';
import {replay} from './src/rule-engine.mjs';
import {checkBindings} from './src/track-events.mjs';
import {requirementAt,cleanBrief,gameplayRequest} from './src/creation-requirements.mjs';
import {layerGraph,layerFrame} from '../src/layers.mjs';
import {contentValue} from '../src/content.mjs';
import {rangeValues} from './src/guard.mjs';

// Expectations are derived before invocation. Candidate checks can provide
// additional observations, never replace these requirements.
export function expectations(intent,scope){
  const rules=intent.user.records.filter(r=>['sources','sameTeam','attractTeam'].includes(r.field)).map(r=>({...r}));
  const gameplay=gameplayRequest(intent.user.original,...intent.user.revisions);
  if(gameplay){
    const record=intent.user.records.findLast(r=>r.field==='gameplay'&&r.value===gameplay.value);
    if(record)for(const key of ['id','object','shot','afterShot','range','event'])if(record[key]!=null)gameplay[key]=record[key];
  }
  return {revision:intent.revision,rules,event:rules.some(r=>r.last)?undefined:scope?.event,categories:quantities(intent.user),
    ...(gameplay?{gameplay}:{})};
}

function fail(object,frame,reason,fix,category='RULE'){
  throw Object.assign(Error(object+' 第 '+frame+' 帧 '+reason+'，'+fix),{
    issue:{code:category,object,frame,reason,fix,structure:category==='RULE'?'passed':'failed',gameplay:category==='RULE'?'failed':'unverified'}});
}
export function verifyEvents(scene,values,expected){
  const events=(scene.timing?.events??[]).filter(e=>e.sources&&e.result).sort((a,b)=>a.base-b.base);
  const evidence=[],missing=new Set(),visual=[];
  const rules=expected?.rules??[];
  // Parallel segments may overlap in time. Only a rule in the segment can
  // associate an event with a level, even after retiming the composition.
  const levels=new Map(),starts=new Set();
  if(rules.some(r=>r.fromLevel!=null))for(const segment of scene.playback?.segments??[]){
    starts.add(segment.level);
    for(const rule of segment.rules)levels.set(rule.id,segment.level);
  }
  const covered=new Set();
  const rows=new Map(scene.objects.map(n=>[n.id,n]));
  const linked=(scene.timing?.events??[]).filter(e=>e.sources!==undefined||e.result!==undefined);
  checkBindings(linked.map(e=>({...e,f:e.base})),new Set(scene.trackIds??[]),rows,scene.timing.duration);
  function readability(n,frame){
    const [x,y]=n.tr.pivot;
    const side=n.size?Math.min(...n.size)*n.tr.scale:Infinity;
    if(n.alpha<.1||side<4||x<0||y<0||x>=scene.width||y>=scene.height)
      visual.push(n.id+' 第 '+frame+' 帧主体过小、过淡或中心在画面外，请调整交接位置与可见性');
  }
  for(const e of events){
    if(expected?.event&&e.id!==expected.event||expected?.eventIds&&!expected.eventIds.includes(e.id))continue;
    const frame=e.base,prior=Math.max(0,frame-1);
    const where={frame,level:levels.get(e.id),last:e===events.at(-1),shot:1+(scene.shots?.findIndex(s=>frame>=s.from&&frame<s.to)??0)};
    const participants=new Set([e.id,e.result,...e.sources]);
    const applicable=rules.filter(r=>!r.object||participants.has(r.object)).map(r=>r.object?{...r,object:undefined}:r);
    const amount=requirementAt(applicable,'sources',where);
    const equal=requirementAt(applicable,'sameTeam',where)??(expected?.teamIds?.includes(e.id)?
      {source:'rule',raw:e.id+' · sameTeam',id:e.id}:undefined);
    if(!amount&&!equal)continue;
    const actual=rangeValues(scene,values,prior);
    const graph=layerGraph(scene,actual);
    const before=layerFrame(graph,actual,prior).nodes;
    const at=rangeValues(scene,values,frame),next=layerGraph(scene,at);
    const result=layerFrame(next,at,frame).nodes.get(e.result);
    if(!result?.visible||result.audio||result.group||!result.keys?.length||result.cutIn!==frame)fail(e.result,frame,'融合结果没有按时出现','在事件帧开始结果轨道');
    readability(result,frame);
    if(amount){
      covered.add(amount.id);
      if(!amount.value)missing.add('例外数量不明确');
      else if(amount.value!==e.sources.length)fail(e.id,frame,'参与者应为 '+amount.value+' 个，实际 '+e.sources.length+' 个','只修正本次来源与剩余对象去向');
    }
    const teams=[],skins=[];
    for(const id of e.sources){
      const n=before.get(id);
      if(!n?.visible||n.audio||n.group||!rows.get(id)?.keys?.length)fail(id,prior,'事件来源不可见或缺失','保留独立来源直到交接帧');
      readability(n,prior);
      const team=rows.get(id).logic?.team;
      if(team!=null)teams.push(team);
      const skin=contentValue(actual,n,'asset')??contentValue(actual,n,'color')??n.props?.tint??n.props?.color;
      if(skin)skins.push(skin);
    }
    if(equal){
      covered.add(equal.id);
      if(new Set(teams).size>1){
        const counts=new Map();
        for(const team of teams)counts.set(team,(counts.get(team)??0)+1);
        const main=[...counts].sort((a,b)=>b[1]-a[1])[0][0];
        const id=e.sources.find(id=>rows.get(id).logic?.team!=null&&rows.get(id).logic.team!==main);
        fail(id,frame,e.id+' 含异色逻辑阵营，来源 '+e.sources.join('、'),'更换错误参与者，保留其原阵营');
      }
      if(teams.length!==e.sources.length)missing.add(e.id+' 缺少来源逻辑阵营，不能用皮肤推断');
      if(new Set(skins).size>1)visual.push(e.id+' 第 '+prior+' 帧来源外观不同，请核对颜色表达');
    }
    evidence.push({event:e.id,frame,sources:e.sources,result:e.result,teams,skins,
      assertions:[amount,equal].filter(Boolean).map(r=>({turn:r.turn,raw:r.raw,source:r.source}))});
  }
  const attraction=rules.filter(r=>r.field==='attractTeam');
  if(attraction.length){
    const seen=new Set();
    function inspect(event,frame,actor,target,explicit){
      const shot=1+(scene.shots?.findIndex(s=>frame>=s.from&&frame<s.to)??0);
      const rule=requirementAt(attraction,'attractTeam',{frame,shot,level:levels.get(event)},actor);
      if(!rule)return;
      const key=JSON.stringify([event,rule.id,actor,target]);
      if(seen.has(key))return;
      seen.add(key);
      const ids=[actor,target],teams=ids.map(id=>rows.get(id)?.logic?.team);
      if(!target||!actor||actor===target||!ids.every(id=>scene.trackIds?.includes(id)&&rows.get(id)?.keys?.length)){
        missing.add(event+' 缺少吸引者或有效受力对象');return;
      }
      const active=rangeValues(scene,values,frame);
      const nodes=layerFrame(layerGraph(scene,active),active,frame).nodes;
      if(!ids.every(id=>nodes.get(id)?.visible)){missing.add(event+' 吸引对象不在场');return;}
      if(!teams.every(Boolean)){missing.add(event+' 缺少吸引双方逻辑阵营');return;}
      if(teams[0]!==teams[1])fail(target,frame,event+' 异色吸引，来源 '+actor,'仅对同阵营对象施力');
      if(!explicit){missing.add(event+' 缺少明确吸引动作');return;}
      covered.add(rule.id);
      evidence.push({event,frame,action:'attract',actor,sources:ids,teams,assertions:[rule]});
    }
    for(const e of linked)if(!e.result&&(e.action==='attract'||/吸引|attract/i.test(e.name))){
      const [actor,...targets]=e.sources;
      for(const id of targets.length?targets:[undefined])inspect(e.id,e.base,actor,id,e.action==='attract');
    }
    if(scene.playback?.segments.some(s=>s.rules.some(r=>r.op==='force'&&r.strength>0))){
      if((scene.trackState?.speed??1)!==1)missing.add('调速后缺少吸引时刻证据');
      else replay(scene.playback,scene.timing.duration,{onAttract:(...args)=>inspect(...args,true)});
    }
    for(const r of attraction)if(!covered.has(r.id))missing.add('缺少同色吸引证据 · '+r.raw);
    evidence.sort((a,b)=>a.frame-b.frame);
  }
  if(rules.some(r=>r.field!=='attractTeam')&&!evidence.some(e=>e.result))missing.add('没有满足范围的已发生融合事件');
  for(const rule of rules){
    const absent=rule.fromLevel!=null&&!starts.has(rule.fromLevel);
    if((rule.last||rule.range||rule.shot||rule.afterShot||rule.fromLevel)&&(!covered.has(rule.id)||absent)&&
      !rules.some(r=>covered.has(r.id)&&r.replaces?.includes(rule.id)&&
        (r.fromLevel==null||r.fromLevel<=rule.fromLevel)))missing.add('缺少指定范围证据 · '+rule.raw);
  }
  return {structure:'passed',gameplay:missing.size||!evidence.length?'unverified':'passed',visual:'review',
    evidence,missing:[...missing],warnings:visual};
}

// Normalize only numbers immediately before a classifier. Keep names, frame
// references and numbered shots untouched.
export function subjectBrief(message){
  return cleanBrief(message).normalize('NFKC').replace(/(?<![第零〇一二两三四五六七八九十百千])([零〇一二两三四五六七八九十百千]+)(?=\s*[根条个只颗枚件组串层排盒])/gu,(word)=>{
    let total=0,digit,unit=10000;
    for(const c of word.replaceAll('两','二').replaceAll('〇','零')){
      const value='零一二三四五六七八九'.indexOf(c);
      if(value>=0){
        if(digit)return word;
        digit=value;
      }else{
        const power={千:1000,百:100,十:10}[c];
        if(power>=unit)return word;
        total+=(digit??1)*power;
        digit=undefined;unit=power;
      }
    }
    return String(total+(digit??0));
  });
}

// Derive nested counts from classifiers, independently of the author's
// editableSets. A group and its children may be different categories.
const merged=/(?:不必|无需|不用|不要)(?:分别|独立|逐个)|合层|合并(?:为|成|到)?一层|作为一层|\bL0\b/i;
export function subjectClauses(message){
  return subjectBrief(message).split(/[。；;！!\n]/).flatMap(part=>merged.test(part)?part.split(/[，,]/):[part]);
}
export function independentBrief(text){
  return /(?:独立|分别|单独|逐个|各自)(?:可以|可|能|地)?(?:独立)?(?:编辑|选择|调整|移动|替换|调节|拖动|修改|控制|操作)|可操作主体|individually|independent(?:ly)? editable/i.test(text)&&
    !merged.test(text);
}
const nonSubject=/粒子|装饰|镜头|分镜|画面|主体|参与|飞进|融合|音轨|音效|音频|旁白|配乐|声部/;
function quantities(user){
  const categories=new Map();
  for(const [turn,message] of [user.original,...user.revisions].entries()){
    const text=subjectClauses(message).filter(part=>{
      if(independentBrief(part))return true;
      if(merged.test(part)){
        for(const name of categories.keys())if(part.includes(name)||/全部|所有|整体/.test(part))categories.delete(name);
      }
      return false;
    }).join('，');
    for(const clause of text.split(/[，,]/)){
      const named=clause.match(/^(.{1,64}?)(?:分别|各自|均|都)(?:可以|可|能)?(?:独立|单独)?(?:编辑|选择|调整|移动|替换|拖动|控制)/);
      if(!named||/\d/.test(named[1]))continue;
      const names=named[1].replace(/^(?:请|让|使|将|把)+/,'').split(/和|与|及|、/).map(s=>s.trim());
      if(names.length<2||names.some(n=>!n||n.length>16||nonSubject.test(n)))continue;
      for(const name of names)categories.set(name,{name,count:1,source:'user',turn,raw:clause});
    }
    const groups=new Map();
    const pattern=/(?:每\s*([根条个只组串层排盒])(?:[\u4e00-\u9fff]{0,8})?\s*)?(?<!第)(\d+)\s*([根条个只颗枚件组串层排盒])\s*((?:(?!每)[\u4e00-\u9fff]){1,20})/gu;
    for(const m of text.matchAll(pattern)){
      const [,per,num,unit,words]=m;
      const name=words.split(/以及|及|和|每|各|并|需要|必须|均可|都可|可独立|要能|分别|可以/)[0];
      if(!name||nonSubject.test(name))continue;
      const parent=per&&groups.get(per);
      const count=Number(num)*(parent?.count??1);
      if(!Number.isSafeInteger(count)||count<1||count>maxLayers)throw Error(name+' 数量超出独立主体上限');
      const item={name,count,source:'user',turn,raw:m[0],...(parent?{parent:parent.name,each:Number(num)}:{})};
      categories.set(name,item);groups.set(unit,item);
    }
  }
  // A single open-ended noun phrase still uses the existing independent
  // subject check. Do not turn arbitrary prose into a category requirement.
  return categories.size>=2?[...categories.values()]:[];
}

export function verifyCategories(scene,values,expected,sets=[]){
  if(!expected?.categories?.length)return [];
  const graph=layerGraph(scene,values),owned=new Set(),groups=new Map();
  const results=new Set(scene.timing.events.filter(e=>e.sources).map(e=>e.result));
  const reports=[];
  for(const spec of expected.categories){
    const named=sets.filter(s=>s.name===spec.name);
    const requested=named.flatMap(s=>s.ids??graph.all.filter(n=>s.prefix&&n.id.startsWith(s.prefix)&&
      !graph.ancestors(n).some(p=>p.id.startsWith(s.prefix))).map(n=>n.id));
    const declared=new Set(requested);
    if(declared.size!==requested.length)fail(spec.name,0,'分组内存在重复 ID','每个主体只能绑定一次','CATEGORY');
    const actual=graph.all.filter(n=>(declared.has(n.id)||n.id===spec.name||n.role===spec.name||n.name?.replace(/[-_#\s]*\d+$/,'')===spec.name)&&
      !results.has(n.id));
    const ids=new Set(actual.map(n=>n.id));
    const repair=spec.count===1?'单个对象或组请用独立 ID 并设置同名 role，不要创建单成员 editableSets':
      '请用独立 ID 和同名 editableSets 分组，按实际层级绑定，勿重复计数';
    if(actual.length!==spec.count)fail(spec.name,0,'需要 '+spec.count+' 个独立主体，实际 '+actual.length+' 个',repair,'CATEGORY');
    const children=new Map();
    for(const n of actual){
      const ancestors=graph.ancestors(n);
      if(owned.has(n.id)||ancestors.some(p=>ids.has(p.id))||n.audio||n.removed||n.disabled||n.invisible||
        n.cutIn>=n.cutOut||/装饰|粒子|decoration|particle/i.test(n.role??'')||n.role&&expected.categories.some(c=>c.name===n.role)&&n.role!==spec.name)
        fail(n.id,n.cutIn,spec.name+' 的身份、生命周期或独立性无效',repair,'CATEGORY');
      if(spec.parent){
        const owner=ancestors.find(p=>groups.get(spec.parent)?.has(p.id));
        if(!owner||owner.cutIn>=n.cutOut||owner.cutOut<=n.cutIn)
          fail(n.id,n.cutIn,'缺少同时在场的父级 '+spec.parent,repair,'CATEGORY');
        children.set(owner.id,(children.get(owner.id)??0)+1);
      }
      owned.add(n.id);
    }
    if(spec.parent)for(const key of groups.get(spec.parent))if(children.get(key)!==spec.each)
      fail(key,graph.nodes.get(key).cutIn,'每个父级需要 '+spec.each+' 个'+spec.name,repair,'CATEGORY');
    groups.set(spec.name,ids);
    reports.push({...spec,ids:[...ids]});
  }
  return reports;
}

export function requestedSubjects(brief,assertions){
    const explicit=[...subjectClauses(brief).filter(independentBrief).join("，").matchAll(/(\d+)\s*(?:根|条|个|只|颗|枚|件|组|串|层|排|盒)\s*([^。；，,\n]{1,40})/g)]
      .filter(m=>!/(装饰|粒子|镜头|分镜|画面|音轨|音频|音效|声部|旁白|配乐)/.test(m[2])).at(-1);
    return (!assertions.categories.length&&Number(explicit?.[1])>1?Number(explicit[1]):undefined);
}
