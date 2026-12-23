// Counts of sampled instants never imply that the intervals between them were seen.
export function reviewCoverage({scene,frames=[],sheets=frames,goals=[],observed=[],verdict,validation}){
  const duration=scene.timing?.duration??scene.duration;
  const ordered=list=>[...new Set(list.filter(f=>Number.isInteger(f)&&f>=0&&f<duration))].sort((a,b)=>a-b);
  const rendered=ordered(frames),returned=ordered(observed);
  const returnedSheets=ordered(sheets),known=new Set([...returnedSheets,...returned]);
  const categories={};
  for(const [key,item] of Object.entries(verdict?.evidence??{})){
    if(!item)continue;
    const selected=ordered(item.frames??[]);
    categories[key]={frames:selected,reportedPass:item.pass??null,unavailable:selected.filter(f=>!known.has(f))};
  }
  const outcomes=(verdict?.outcomes??[]).filter((_,i)=>goals[i]?.kind!=='audio');
  const review=ordered([...Object.values(categories),...outcomes].filter(r=>typeof (r?.reportedPass??r?.pass)==='boolean').flatMap(r=>r.frames??[]).filter(f=>known.has(f)));
  const missing=[];
  let start=0;
  for(const f of [...review,duration]){
    if(f>start)missing.push({from:start,to:f});
    start=f+1;
  }
  const events=scene.timing?.events??[];
  const checks=validation?.samples??[];
  const reported=Object.values(categories).filter(r=>typeof r.reportedPass==='boolean');
  const sampledEvents=checks.filter(s=>s.readability&&s.readability!=='unverified');
  const longestGap=missing.reduce((a,b)=>!a||b.to-b.from>a.to-a.from?b:a,null);
  return {duration,rendered,returned,returnedSheets,reviewed:review,categories,missing,longestGap,
    scope:!review.length?'no-review':missing.length?'sampled':'all-frames-reported',
    structure:validation?.structure??'unverified',audio:validation?.audio?.status??'unverified',
    events:events.length,checkedEvents:new Set(sampledEvents.map(s=>s.id).filter(Boolean)).size,
    categoryCount:reported.length,humanReview:'unknown',fullAcceptance:'unverified'};
}
export function coverageNote(c){
  return '结构检查'+(c.structure==='passed'?'通过':c.structure==='failed'?'失败':'未确认')+'，渲染抽检 '+c.rendered.length+' 帧，Agent 复核引用 '+c.reviewed.length+'/'+c.duration+
    ' 帧。'+(c.longestGap?'最长未复核区间为第 '+c.longestGap.from+' 至 '+(c.longestGap.to-1)+' 帧。':'')+
    (c.audio==='unverified'?'声音未验收。':'')+'抽检与自评不能证明整片通过。';
}
