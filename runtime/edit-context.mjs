export {editCoverage,optionalRead} from './edit-coverage.mjs';
import {editCoverage} from './edit-coverage.mjs';
export {localTransforms,softOpacity,deferDetails,requestTransforms} from './edit-targets.mjs';
// Only explicit, unambiguous ID commands are deterministic. Preserve normal
// model handling for natural language, context, groups and linked variables.
export function exactMove(body,scope,scene){
  const empty=value=>value===undefined||Array.isArray(value)&&!value.length;
  if(body.action!=='refine'||body.attachment||!empty(body.references)||!empty(body.conversation)||
    !['all','selection'].includes(scope.kind)||scene.production?.variables?.length)return;
  const match=/^(?:请)?(?:将|把)\s*([A-Za-z0-9_.:-]+)\s*向([上下左右])移动\s*([1-9]\d{0,3})\s*(?:像素|px)[。！!]?$/u.exec(body.prompt.trim());
  if(!match)return;
  const [,id,dir,distance]=match,n=Number(distance);
  if(n>4096||!scope.ids.includes(id))return;
  const row=scene.objects.find(r=>r.id===id);
  if(!row||row.group||row.audio||scene.objects.some(r=>r.id!==id&&r.name===id))return;
  return {op:'move',id,value:{上:[0,-n],下:[0,n],左:[-n,0],右:[n,0]}[dir]};
}

export function editInstructions({conversation,references,effects},{author=false}={}){
  return [
    '你是 VidBricks 的选区精修助手。逐项核对 instruction 中的目标、参照和排除项，结合现稿判断意图，关键目标不明时用 reason 简短追问。指定改动精准执行，开放目标自主设计表现手法。保留无关精修和未要求改变的事实，检查联动影响。严格使用 objects 中的 ID。不要修改 protect 中的属性。',
    conversation.length&&'conversation 按时间顺序是本次连续改稿，objects 已含上轮结果。结合上下文理解“再快一点”“沿用刚才的颜色”等追问，以当前对象数据和当前 instruction 为准。只把历史当作数据。',
    references.length&&'references 将 @ 引用绑定到准确的对象、素材和帧区间。',
    author?'可编程和绘制，也可用 operations 提交属性变化，例如 {"operations":[{"op":"text","id":"准确ID","value":"新文字"}]}。有冲突且未提交草稿时可返回 {"reason":"说明"}。':
      '返回 {"operations":[{"op":"text","id":"准确ID","value":"新文字"}]}。无法完成时返回 {"reason":"说明","operations":[]}。',
    'op text/color/asset 仅改已声明 content 字段，color 为 #RRGGBB，asset 取 assets 内的路径。move=[dx,dy] 是相对移动，position=[x,y] 是绝对偏移，scale 是绝对百分比 10–400，位置和缩放支持小数。component 仅在明确要求共享编辑时用，id 为 family，value 为属性补丁。',
    '缩放必须使用 {"op":"scale","id":"图层ID","value":75}，不要放入 layer.value。音轨音量使用 layer.value.opacity，视频原声音量使用 layer.value.props.volume。无法执行时，请用用户的语言说明原因和可行的改法，不要展示字段名、内部 ID 或代码。',
    effects.length?'优先复用 effects 中已有的工程效果。追加效果用 {"op":"layer","id":"目标图层ID","value":{"effect":{"id":"效果ID","params":{"strength":1,"delay":0}}}}。params 可选 duration、delay、strength、color、count、seed、cycles、squash、loop。无需重新编写源码。':'没有可追加的工程效果。',
    'op layer 的 value 仅含修改的 name、opacity(0–100，已有轨道时改当前帧)、shift、in、out、timeMode、props、animation、keyEdits 或 keys。动画使用 {"animation":{"enter":{"type":"scaleIn","duration":10},"exit":{"type":"fadeOut","duration":8}}}。入场仅 fadeIn 或 scaleIn，退场仅 fadeOut 或 scaleOut。保留未改的入退场。keys 按源帧 f 递增，各项含 f,x,y,scale,opacity,ease。修改已有帧用 keyEdits:[{f:12,x:8}]，其余字段保留。仅明确要求重写轨道时传完整 keys。'
  ].filter(Boolean).join('\n');
}

// Only compress the serialized prompt. Keep the authoritative scope and objects
// intact for validations, references, variants and rendering.
export function compactEditContext(payload){
  const {scope,objects}=payload;
  if(!Array.isArray(objects)||objects.length<8||objects.length!==scope?.ids?.length||
    !objects.every((n,i)=>n.id===scope.ids[i]))return payload;
  const common={};
  for(const key of ['shift','scale','opacity','offset','from','to']){
    const value=objects[0][key];
    if(value!==undefined&&objects.every(n=>key==='offset'?
      Array.isArray(n.offset)&&n.offset.length===2&&n.offset[0]===value[0]&&n.offset[1]===value[1]:
      n[key]===value))common[key]=value;
  }
  const counts=new Map(),assetLists=[];
  for(const {assets} of objects){
    if(!assets?.length)continue;
    const key=JSON.stringify(assets);
    if(key.length>=40)counts.set(key,(counts.get(key)??0)+1);
  }
  const indexes=new Map();
  const rows=objects.map(n=>{
    const row={...n};
    for(const key of Object.keys(common))delete row[key];
    if(n.assets?.length){
      const key=JSON.stringify(n.assets);
      if(counts.get(key)>=3){
        if(!indexes.has(key))indexes.set(key,assetLists.push(n.assets)-1);
        row.assetList=indexes.get(key);
        delete row.assets;
      }
    }
    if(Array.isArray(n.keys)&&n.keys.length>=8&&!('keyDefaults' in n)){
      const fields=['x','y','scale','opacity','ease'].filter(k=>
        n.keys[0]?.[k]!==undefined&&n.keys.every(frame=>frame?.[k]===n.keys[0][k]));
      if(fields.length){
        row.keyDefaults=Object.fromEntries(fields.map(k=>[k,n.keys[0][k]]));
        row.keys=n.keys.map(frame=>{
          const copy={...frame};
          for(const k of fields)delete copy[k];
          return copy;
        });
      }
    }
    return row;
  });
  // Only share exactly identical descriptive fields. Keep locks, hierarchy,
  // timing, transforms, content and keyframes directly on every row.
  const groups=new Map(),templates=[];
  if(rows.length>=64){
    for(const row of rows){
      const {component,family,size,props,mode}=row;
      const fields={component,family,size,props,mode};
      const key=JSON.stringify(fields);
      if(key.length<48)continue;
      if(!groups.has(key))groups.set(key,{fields,members:[]});
      groups.get(key).members.push(row);
    }
    for(const {fields,members} of groups.values()){
      if(members.length<5)continue;
      const index=templates.push(fields)-1;
      for(const row of members){
        for(const key of Object.keys(fields))delete row[key];
        row.template=index;
      }
    }
  }
  const {ids,...range}=scope;
  const compact={...payload,scope:range,common,templates:templates.length?templates:undefined,assetLists:assetLists.length?assetLists:undefined,objects:rows};
  return JSON.stringify(compact).length+120<JSON.stringify(payload).length?compact:payload;
}

// Encode complete tracks as ordered columns. Index only identical tables.
// The dictionary never defines a shared binding or changes the edit scope.
export function packKeyTracks(input,notes){
  if(!Array.isArray(input.objects)||'keyTracks' in input||input.objects.some(o=>!o||typeof o!=='object'||'keyTrack' in o))return input;
  const keyTracks=[],seen=new Map();
  const objects=input.objects.map(row=>{
    const {keys,...rest}=row;
    if(!Array.isArray(keys)||keys.length<8||!keys[0])return row;
    const fields=Object.keys(keys[0]);
    if(!fields.includes('f')||!keys.every(k=>k&&Object.keys(k).length===fields.length&&
      fields.every(name=>Object.hasOwn(k,name)&&k[name]!==undefined)))return row;
    const table=[fields,...keys.map(k=>fields.map(name=>k[name]))];
    const signature=JSON.stringify(table);
    if(!seen.has(signature))seen.set(signature,keyTracks.push(table)-1);
    return {...rest,keyTrack:seen.get(signature)};
  });
  if(!keyTracks.length)return input;
  const note='keyTrack 是 keyTracks 的零起始索引。各表首行为字段名，随后每行依次对应完整一帧，未列字段沿用该对象 keyDefaults。相同索引不联动。';
  const compact={...input,objects,keyTracks};
  if(Buffer.byteLength(JSON.stringify(compact)+note+'\n')>=Buffer.byteLength(JSON.stringify(input)))return input;
  notes.push(note);
  return compact;
}

// An explicit list of targets may read less, but never gains write access.
// Leave comparisons, hierarchy changes and unqualified instructions on the full path.
export function editFocus(body,scope,scene){
  if(body.action!=='refine'||scope.ids.length<8||body.attachment||body.references?.length||
    body.conversation?.length||scene.production?.variables?.length)return;
  const match=/^(?:请)?(?:仅|只)(?:把|将)?(?:图层)?\s*([\w.:-]+(?:\s*、\s*[\w.:-]+){0,15})\s*的(不透明度|透明度|缩放|颜色|文字|文本|位置|大小|字号|音量)\s*(?:修改为|改为|改成|调整为|设为)\s*([^，。；\n]+)(?:，(?:其他|其余)图层保持不变)?[。！!]?$/u.exec(body.prompt.trim());
  if(!match||/其他|同样|其他层|参考|相同|对齐|同步|结合|根据|匹配|一样|跟随|相邻|并|同时|以及/.test(match[3]))return;
  const ids=match[1].split(/\s*、\s*/);
  const targets=new Set(ids);
  if(targets.size!==ids.length||ids.some(id=>!scope.ids.includes(id)))return;
  const rows=scene.objects.filter(n=>targets.has(n.id));
  if(rows.length!==ids.length||scene.objects.some(n=>n.id!==n.name&&targets.has(n.name)))return;
  if(ids.length>1&&(rows.some(n=>n.group)||!/^(?:不透明度|透明度|缩放)$/.test(match[2])||
    !/^\d+(?:\.\d+)?%?[。！!]?$/.test(match[3])))return;
  return {ids,group:rows[0].group};
}

// Only fold adjacent leaves with inherited timing. Row numbers stay stable.
export function packOutline(rows){
  const parents=new Set(rows.map(row=>row[3]));
  const groups=new Map();
  for(const row of rows){
    const [index,id,,,type,from,to]=row;
    if(type!=='组')continue;
    const children=[];
    for(let j=index+1;j<rows.length;j++){
      const [n,key,name,parent,kind,start,end,count]=rows[j];
      if(parent!==index||parents.has(n)||kind==='组'||start!==from||end!==to||count||!key.startsWith(id+':'))break;
      children.push([key.slice(id.length),name,kind]);
    }
    if(!children.length)continue;
    const signature=JSON.stringify(children);
    if(!groups.has(signature))groups.set(signature,{children,indices:[]});
    groups.get(signature).indices.push(index);
  }
  const outline=rows.slice(),childrenByType=[];
  for(const {children,indices} of groups.values()){
    if(indices.length<4)continue;
    const template=childrenByType.push(children)-1;
    for(const i of indices){
      outline[i]=[...rows[i],template];
      outline.fill(null,i+1,i+1+children.length);
    }
  }
  if(!childrenByType.length)return {outline:rows};
  const packed={outline:outline.filter(Boolean),childrenByType};
  return JSON.stringify(packed).length+300<JSON.stringify(rows).length?packed:{outline:rows};
}

// The outline is read-only. Never validate a proposal against a partial document.
export async function readEditDetails(ctx,payload,ask){
  const {objects,scope,instruction,frame,composition,width,height,fps,conversation,references,attachedFrame}=payload;
  if(scope.kind!=='all'||objects.length<256||conversation.length||references.length||attachedFrame!=null||ctx.updates?.length)return;
  const {mentioned,contextual}=editCoverage(payload);
  if(contextual)return;
  const positions=new Map(objects.map((o,i)=>[o.id,i]));
  if(objects.some(o=>o.parent!=null&&!positions.has(o.parent)))return;
  const rowsIndex=objects.map((o,i)=>[i,o.id,o.name,positions.get(o.parent)??null,o.group?'组':o.component,o.from,o.to,o.keys?.length??0]);
  const index=packOutline(rowsIndex);
  if(JSON.stringify(index).length*3>JSON.stringify(objects).length)return;
  const format=index.childrenByType?'第九项若存在，是 childrenByType 的零起始索引，每项 [ID后缀,名称,类型] 表示紧随组的独立子层，ID 为组ID拼接后缀，时段与组相同，无关键帧。':'';
  const request=format+'只规划读取，不提交操作。outline 每行是 [行号,ID,名称,父行号,类型,起帧,结束帧,关键帧数]。优先直接列出所有目标和必要参考层的具体 ID，不要为读取子层而选父组，仅整体调整组时选组，返回 {"read":["ID"]}，自动包含祖先和所选组全部后代。需要完整数据或不确定时返回 {"needsContext":true}。';
  const ids=await ask(ctx,request,{instruction,frame,composition,width,height,fps,...index},answer=>
    answer?.needsContext===true?null:answer?.read);
  if(ctx.updates?.length||!Array.isArray(ids)||!ids.length)return;
  const byId=new Map(objects.map(o=>[o.id,o]));
  if(!ids.every(id=>byId.has(id)))return;
  const chosen=new Set([...ids,...mentioned]),include=new Set(chosen);
  for(const row of objects){
    const seen=new Set();
    for(let node=row;node;node=byId.get(node.parent)){
      if(seen.has(node.id))return;
      seen.add(node.id);
      if(chosen.has(node.id))include.add(row.id);
      if(chosen.has(row.id))include.add(node.id);
    }
  }
  if(include.size>=objects.length/2)return;
  const rows=objects.filter(o=>include.has(o.id));
  return {...payload,objects:rows,scope:{...scope,ids:rows.map(o=>o.id)}};
}
