import {maxLayers} from './src/creation-limits.mjs';
import {sampleSteps,onlyRotation} from './creation-motion.mjs';
import {limits} from '../src/layers.mjs';

// Only report literal key positions. Repeated formulas are checked on the
// expanded rows by the compiler. Never sort or merge conflicting poses.
export function frameIssue(id,keys,i,from,to){
  const f=keys[i]?.f,prev=keys[i-1]?.f;
  const reason=!Number.isSafeInteger(f)?'关键帧 f 需要整数':
    f<from||f>=to?'关键帧应在图层时间范围内，第 '+f+' 帧越界，允许的绝对帧为 '+from+' 至 '+(to-1)+'，结束帧不含在内':
    i>0&&f<=prev?'关键帧 '+f+(f===prev?' 与上一帧重复':' 排在 '+prev+' 之后'):'';
  if(!reason){
    for(const [field,[min,max]] of Object.entries(limits)){
      if(!Object.hasOwn(keys[i],field))continue;
      const actual=keys[i][field],unit=field==='x'||field==='y'?'px':'%';
      if(!Number.isFinite(actual)||actual<min||actual>max)
        return {code:'TRACK_RANGE',object:id,field:'keys['+i+'].'+field,frame:f,actual,allowed:[min,max],unit,
          reason:'实际值 '+JSON.stringify(actual)+'，允许 '+min+' 至 '+max+unit,fix:'修改该通道的数值'};
    }
    return;
  }
  return {code:f<from||f>=to?'TRACK_TIMING':'TRACK_KEYS',object:id,field:'keys['+i+'].f',actual:f??null,allowed:[Math.max(from,(prev??from-1)+1),to-1],unit:'frame',...(Number.isSafeInteger(f)?{frame:f}:{}),
    reason,fix:'按动作意图用 video_patch 的 changes.keys 替换轨道，绝对帧严格递增、不可重复，范围 '+from+' 至 '+(to-1)};
}

// Additional evidence after a rejected scene. Never infer values of expressions,
// expand user code, or substitute this scan for compilation and rendering.
export function relatedIssues(program,settings){
  const rows=program?.objects,duration=Math.round(settings?.fps*settings?.seconds);
  if(!Array.isArray(rows)||rows.length>maxLayers||!Number.isSafeInteger(duration)||program.playback||program.simulation)return [];
  const issues=[],byId=new Map(),duplicate=new Set();
  const clean=s=>s.replace(/Bearer\s+\S+|sk-[\w-]+/gi,'[redacted]');
  const put=(id,field,fix)=>{
    if(issues.length<12)issues.push({id:clean(id).slice(0,180),field,fix:clean(fix)});
  };
  for(const row of rows){
    if(!row||typeof row.id!=='string')continue;
    if(byId.has(row.id))duplicate.add(row.id);
    byId.set(row.id,row);
  }
  for(const id of duplicate)put(id,'id','重复 ID，先区分实例并同步引用');
  for(const [id,row] of byId){
    if(issues.length===12)break;
    if(duplicate.has(id)||row.repeat||row.part)continue;
    for(const field of ['pivot','size']){
      if(!Array.isArray(row[field]))continue;
      for(const axis of [0,1]){
        if(row[field][axis]==null)put(id,field+'['+axis+']','坐标或尺寸为空，请检查脚本索引和数值运算。JSON 会将 NaN 和 Infinity 转为 null');
      }
    }
    const parent=byId.get(row.parentId);
    if(parent&&!duplicate.has(parent.id)&&!parent.part&&!parent.resourceId&&!parent.component&&(parent.kind??parent.type)!=='group')
      put(id,'parentId','父级 '+parent.id.slice(0,180)+' 不是组，请保留其画面并用独立组绑定');
    const from=row.from??0,to=row.to??duration;
    if(!Number.isSafeInteger(from)||!Number.isSafeInteger(to))continue;
    if(from<0||from>=to||to>duration)put(id,'from/to','要求 0 ≤ from < to ≤ '+duration);
    if(row.keys?.length&&row.motion&&!onlyRotation(row.motion))put(id,'keys/motion','只保留一种运动定义');
    if(row.motion&&!row.component&&!row.resourceId){
      const steps=sampleSteps(row.motion,to-from);
      if(!steps&&to-from>1)put(id,'motion.steps','步数应为正整数');
    }
    if(!Array.isArray(row.keys))continue;
    for(const [i,k] of row.keys.entries()){
      if(issues.length===12)break;
      const key='keys['+i+']';
      const problem=frameIssue(id,row.keys,i,from,to);
      if(problem)put(id,problem.field,problem.reason+'。'+problem.fix);
      if(!k||typeof k!=='object')continue;
      for(const [field,[lo,hi]] of Object.entries(limits)){
        if(problem?.field!==key+'.'+field&&Object.hasOwn(k,field)&&(!Number.isFinite(k[field])||k[field]<lo||k[field]>hi))put(id,key+'.'+field,'允许 '+lo+' 至 '+hi);
      }
      const extra=Object.keys(k).find(n=>!['f','ease','rotate','rotation'].includes(n)&&!Object.hasOwn(limits,n));
      if(extra)put(id,key,'不支持 '+extra.slice(0,80)+'，关键帧仅含 f、x、y、scale、opacity、rotate、ease');
    }
  }
  return issues;
}

// Use the compiler's resolved nodes and visibility set. Never repair a count
// by dropping instances or naming an unrelated decorative layer.
export function bindingSummary(set,ids,unique,visible,graph){
  if(!Array.isArray(ids))return 'ids 应为独立 ID 数组，也可用 prefix 指定前缀';
  const short=id=>typeof id==='string'?id.slice(0,42):'非字符串';
  const notes=[set.prefix?'前缀 '+short(set.prefix)+' 匹配 '+ids.length:'声明 '+ids.length+' 项，唯一 ID '+unique.size];
  const seen=new Set(),problems=new Map();
  const add=(label,value)=>{
    if(!problems.has(label))problems.set(label,new Set());
    const values=problems.get(label);
    if(values.size<3)values.add(value);
  };
  for(const id of ids){
    if(seen.has(id)){add('重复',short(id));continue;}
    seen.add(id);
    const node=graph.nodes.get(id);
    if(!node){add('缺失',short(id));continue;}
    if(!visible.has(id))add('不可见',short(id));
    const parent=graph.ancestors(node).find(p=>unique.has(p.id));
    if(parent)add('嵌套',short(id)+' → '+short(parent.id));
  }
  for(const [label,values] of problems)notes.push(label+' '+[...values].join('、'));
  return notes.join('，');
}
