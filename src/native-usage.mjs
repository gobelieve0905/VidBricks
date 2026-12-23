// Codex totals belong to the thread, last belongs to a single model response.
// A resumed thread has no reliable baseline until a fresh response arrives.
const fields=['totalTokens','inputTokens','cachedInputTokens','outputTokens','reasoningOutputTokens'];
export function combineUsage(previous,current){
  if(!previous)return current;
  if(!current)return previous;
  const next={...current,updates:previous.updates+current.updates};
  for(const key of fields)if(previous[key]!=null||current[key]!=null)
    next[key]=Number.isFinite(previous[key])&&Number.isFinite(current[key])?previous[key]+current[key]:null;
  return next;
}
export function turnUsage(resumed=false){
  let usage,prior;
  return ({total,last}={})=>{
    if(!last&&!total)return usage;
    if(total&&prior&&fields.every(k=>total[k]===prior[k]))return usage;
    const delta={updates:1,last,threadTotal:total};
    for(const k of fields){
      const value=total?.[k],base=prior?.[k]??(!resumed&&!usage?0:null);
      if(Number.isFinite(value)&&Number.isFinite(base)&&value>=base)delta[k]=value-base;
      else if(Number.isFinite(last?.[k]))delta[k]=last[k];
    }
    prior=total;
    usage=combineUsage(usage,delta);
    return usage;
  };
}
