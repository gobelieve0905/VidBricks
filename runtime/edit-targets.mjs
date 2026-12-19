// Resolve only explicit, independent transforms. Never infer a target from
// proximity, scene order, or a partial match inside a longer name.
function transformTargets(text,objects,strict=false){
  if(!/^(?:请)?(?:只|仅)/.test(text))return;
  const clauses=text.replace(/^(?:请)?(?:只|仅)(?:调整|修改|把|将)?/,'').split(/[，。；]/).map(s=>s.trim()).filter(Boolean);
  const unique=rows=>rows.length===1?rows[0]:undefined;
  const parts=o=>(o.name??'').split(/\s*·\s*/);
  let area,group,groupType,expected;
  const corners=/^四角(.+)$/.exec(clauses[0]);
  if(corners){area=corners[1];expected=4;clauses.shift();}
  const count=/^[^，。]{1,24}的([两二三四五六七八九])个(?:对象|图层|装饰|元素)$/.exec(clauses[0]);
  let container;
  if(strict&&count){
    const place=clauses[0].split('的')[0].replace(/上$/,'');
    if(!place)return;
    container=unique(objects.filter(o=>o.group&&o.name?.split(/[和与]/).includes(place)));
    if(!container)return;
  }
  const exclusions=[];
  if(count){expected=count[1]==='两'?2:'一二三四五六七八九'.indexOf(count[1])+1;clauses.shift();}
  const expectedOps=new Map();
  for(const clause of clauses){
    if(strict&&/^(保持|不要|不修改)/.test(clause)){
      const keep=/^保持(?:([^，。]{1,12})及)?其他图层(?:和关键帧)?不变$/.exec(clause);
      if(keep?.[1]){
        const excluded=unique(objects.filter(o=>o.name===keep[1]||o.id===keep[1]));
        if(!excluded)return;
        exclusions.push(excluded.id);
      }
      if(!keep&&!(group&&(clause==='不要移动'+groupType+'组'||clause==='不修改其他'+groupType+'或任何关键帧')))return;
    }
    if(/^(?:保留所有动画|其他图层不动|保持[^，。]*不变|不要移动[^，。]+组|不修改其他[^，。]+)$/.test(clause))continue;
    const match=/^(?:把|将)?(.+?)(?:各?向([上下左右])移动\s*(\d+)\s*(?:像素|px)|(缩放|不透明度)(?:设为|改为)\s*(\d+)%)$/.exec(clause);
    if(!match)return;
    const [,,direction,distance,property,amount]=match;
    const n=Number(distance??amount);
    const operation=direction?{op:'move',value:{上:[0,-n],下:[0,n],左:[-n,0],右:[n,0]}[direction]}:
      property==='缩放'?{op:'scale',value:n}:{op:'layer',value:{opacity:n}};
    let label=match[1].trim().replace(/的$/,'');
    const numbered=/^编号\s*(\d+)\s*([^的]+)的(.+)$/.exec(label);
    if(numbered){
      const [,number,type,child]=numbered;
      groupType=type.trim();
      group=unique(objects.filter(o=>o.group&&o.name?.split(/\s+/).slice(-2).join(' ')===type.trim()+' '+number));
      if(!group)return;
      label=child;
    }else if(group){
      const prefix=['同一个'+groupType+'内部的','同一个'+groupType+'的'].find(s=>label.startsWith(s));
      if(!prefix)return;
      label=label.slice(prefix.length);
    }
    if(strict&&label.includes('、')&&objects.some(o=>o.name===label||o.id===label))return;
    if(label.includes('和')&&objects.some(o=>o.name===label||o.id===label))return;
    for(const name of label.split(/[和、]/).map(s=>s.trim())){
      if(!name)return;
      const row=unique(objects.filter(o=>{
        if(group&&o.parent!==group.id)return false;
        const fields=parts(o);
        if(area)return /^(左|右)(上|下)$/.test(name)&&fields.length===2&&fields[0]===name&&fields[1]===area;
        return o.id===name||o.name===name||((group||container)&&fields[0]===name)||
          (fields.length===2&&fields[1]+' '+fields[0]===name);
      }));
      if(!row||row.group||expectedOps.has(row.id)||(container&&row.parent!==container.id))return;
      expectedOps.set(row.id,operation);
    }
  }
  if(exclusions.some(id=>expectedOps.has(id)))return;
  if(expectedOps.size>=2&&expectedOps.size<=16&&(!expected||expectedOps.size===expected))return expectedOps;
}

export function transformContext(payload){
  const {instruction,objects,scope,conversation,references,attachedFrame}=payload;
  if(scope.kind!=='all'||objects.length<256||conversation.length||references.length||attachedFrame!=null)return;
  const expectedOps=transformTargets(instruction,objects);
  if(!expectedOps)return;
  const targets=[...expectedOps.keys()];
  const byId=new Map(objects.map(o=>[o.id,o])),include=new Set();
  for(const id of targets){
    const seen=new Set();
    for(let row=byId.get(id);row;row=byId.get(row.parent)){
      if(seen.has(row.id)||row.parent!=null&&!byId.has(row.parent))return;
      seen.add(row.id);
      include.add(row.id);
    }
  }
  const rows=objects.filter(o=>include.has(o.id));
  const full={...payload,objects:rows,scope:{...scope,ids:rows.map(o=>o.id)},targets};
  return {full,expectedOps,first:deferDetails(full,expectedOps)};
}

// Only defer ancestor animation for a verified set of static transforms.
export function deferDetails(full,expectedOps){
  let omitted=false;
  const compact=full.objects.map(row=>{
    const copy={...row};
    if(row.assets?.length>=16){
      copy.assetCount=row.assets.length;
      delete copy.assets;
      omitted=true;
    }
    if(expectedOps&&!expectedOps.has(row.id)&&row.keys?.length>=16){
      copy.keyCount=row.keys.length;
      delete copy.keys;
      omitted=true;
    }
    return copy;
  });
  return omitted?{...full,objects:compact}:full;
}

export async function requestTransforms(ctx,payload,ask,instructions,validate){
  const local=transformContext(payload);
  if(!local)return;
  const {first,full,expectedOps}=local;
  const rule='仅对 targets 中每个 ID 各提交一项指定变换，保留祖先和动画。需要更多数据时返回 {"needsContext":true}。';
  for(const input of new Set([first,full])){
    let requested=false;
    const hint=input===full?'':'assetCount 和 keyCount 是省略的素材候选和祖先关键帧数量，可请求补读。';
    const result=await ask(ctx,instructions+'\n'+rule+hint,input,answer=>{
      requested=answer?.needsContext===true;
      const ops=answer?.operations;
      if(ctx.updates?.length||answer?.needsContext||!Array.isArray(ops)||ops.length!==full.targets.length||
        !full.targets.every(id=>{
          const op=ops.find(item=>item?.id===id),expected=expectedOps.get(id);
          return op?.op===expected.op&&JSON.stringify(op.value)===JSON.stringify(expected.value);
        }))return null;
      const proposed=validate(answer);
      return proposed.affected?.some(id=>!full.targets.includes(id))?null:proposed;
    });
    if(result||!requested||ctx.updates?.length)return result;
  }
}

// A deterministic edit must account for every clause, including exclusions.
// Less strict matches still go through the model-assisted route.
export function localTransforms(payload){
  const {scope,conversation,references,attachedFrame,instruction,objects}=payload;
  if(scope.kind!=='all'||conversation.length||references.length||attachedFrame!=null)return;
  const ops=transformTargets(instruction,objects,true);
  if(!ops)return;
  const result=[];
  for(const [id,op] of ops){
    const row=objects.find(o=>o.id===id);
    if(!row||row.anchor||row.locked||row.protect?.length||op.op==='scale'&&row.scale==null)return;
    if(op.op==='scale'&&(op.value<10||op.value>400)||op.op==='layer'&&op.value.opacity>100||
        op.op==='move'&&op.value.some(n=>Math.abs(n)>4096))return;
    result.push({id,...op});
  }
  return result;
}

// Only resolve the subject. The model chooses the strength of a qualitative change.
export function softOpacity(payload){
  const {scope,objects,instruction,conversation,references,attachedFrame}=payload;
  if(scope.kind!=='all'||objects.length<8||conversation.length||references.length||attachedFrame!=null)return;
  const match=/^(?:请|帮我)?(?:把|让)?([^，。；\n]{2,40}?)(?:有点抢眼，(?:帮我)?把它)?(?:调淡|淡化|变淡|调透明)(?:一点|一些|点)(?:，其他(?:图层)?不动)?[。！!]?$/u.exec(instruction);
  if(!match)return;
  const matches=objects.filter(o=>o.id===match[1]||o.name===match[1]);
  if(matches.length!==1||matches[0].group)return;
  const row=matches[0];
  const ancestors=new Set([row.id]);
  const map=new Map(objects.map(o=>[o.id,o]));
  for(let o=row;o.parent;){
    if(!map.has(o.parent)||ancestors.has(o.parent))return;
    ancestors.add(o.parent);
    o=map.get(o.parent);
  }
  const rows=objects.filter(o=>ancestors.has(o.id));
  return deferDetails({...payload,objects:rows,targets:[row.id],scope:{...scope,ids:rows.map(o=>o.id)}},new Set([row.id]));
}
