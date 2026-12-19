// One record per requested sample, including all retries in chronological order.
export function summarizeAds(records){
  const buckets=new Map(),seen=new Set();
  for(const r of records){
    const dimensions=['mode','model','version','platform','entry','sample'];
    const keys=dimensions.map(k=>r[k]);
    if(!r.id||seen.has(r.id)||keys.some(v=>typeof v!=='string'||!v.trim()))throw Error('样本编号重复或缺少维度');
    seen.add(r.id);
    const key=JSON.stringify(keys);
    const counts=buckets.get(key)??{
      ...Object.fromEntries(dimensions.map(k=>[k,r[k]])),total:0,
      first:{pass:0,total:0},direct:{pass:0,total:0},protected:{pass:0,total:0},delivery:{pass:0,total:0},
      failed:0,timeout:0,cancelled:0,unknownUsage:0,previewMs:[],retries:0
    };
    buckets.set(key,counts);
    if(!['ready','failed','timeout','cancelled'].includes(r.status)||!Number.isFinite(r.start)||!r.attempts?.length)
      throw Error('缺少请求时间、尝试或结束状态');
    let last=r.start,first;
    for(const a of r.attempts){
      if(!Number.isFinite(a.checked)||a.checked<last)throw Error('校验时间无效');
      last=a.checked;
      if(a.usable===true&&first===undefined)first=a.checked;
    }
    counts.total++;
    counts.retries+=r.attempts.length-1;
    if(r.attempts.some(a=>!Number.isFinite(a.tokens)))counts.unknownUsage++;
    if(r.status!=='ready')counts[r.status]++;
    else if(first===undefined)throw Error('缺少可用预览时间');
    if(first!==undefined)counts.previewMs.push(first-r.start);
    const add=(metric,pass)=>{
      if(typeof pass!=='boolean')return;
      metric.total++;
      if(pass)metric.pass++;
    };
    add(counts.first,r.attempts[0].technical===true);
    add(counts.direct,r.direct);
    add(counts.protected,r.rounds?.length===3&&r.rounds.every(v=>typeof v==='boolean')?r.rounds.every(Boolean):undefined);
    add(counts.delivery,r.delivered);
  }
  return [...buckets.values()];
}
