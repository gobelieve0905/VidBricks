import {hash} from '../../src/files.mjs';

export function fingerprint(issue){
  return hash(JSON.stringify([issue.code,issue.object,issue.field,issue.frame,issue.expression,issue.reason,issue.anchor,issue.link,issue.related])).slice(0,16);
}

// Per-task cycle detection. Distinct errors, layer revisions and successful
// renders can progress without a ceiling on turns, tools or tokens.
export function creationLoop(){
  const rejected=new Set(),probes=new Set(),truncated=new Set();
  let failures=0;
  // Repeated, measured transparent output with the same saturated clock
  // needs a component repair even if the scene or the probe frame changed.
  function clockFault(issue){
    return issue?.code==='CONTROL_UNCHANGED'&&issue.clock==='saturated'&&issue.component&&
      JSON.stringify([issue.component,issue.field,issue.object]);
  }
  let lastProbe,lastRejection;
  function cycle(set,key){
    if(set.has(key))return true;
    set.add(key);return false;
  }
  return {
    probe(text,revision){
      let reason=String(text??'请检查图层和素材').slice(0,500),issue;
      try{
        const value=JSON.parse(text);
        if(typeof value?.code==='string'&&typeof value.reason==='string'){
          issue=value;
          const {object,field,frame,expression,fix}=issue;
          reason=[object,field,frame==null?'':'第 '+frame+' 帧',expression,issue.reason,fix].filter(Boolean).join(' · ').slice(0,560);
        }
      }catch{}
      const key=issue?fingerprint(issue):hash(String(text??reason));
      const fault=clockFault(issue),repeat=cycle(probes,key+':'+revision)||!!fault&&lastProbe===fault;
      lastProbe=fault;
      return {repeat,failures:++failures,reason};
    },
    rendered(){probes.clear();failures=0;lastProbe=lastRejection=undefined;},
    stalled(stage,revision){return cycle(truncated,stage+':'+revision);},
    reject(issue,program,drawings){
      // Parent, event, sibling or source changes can fix an unchanged row.
      const revision=hash(JSON.stringify([program,drawings]));
      const fault=clockFault(issue),repeat=cycle(rejected,fingerprint(issue)+':'+revision)||!!fault&&lastRejection===fault;
      lastRejection=fault;
      return repeat;
    }
  };
}
