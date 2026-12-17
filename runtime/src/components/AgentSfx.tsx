import {sound} from '../component';

export const AgentSfx = sound('AgentSfx',1,{props:{},content:{
  asset:{type:'audio',label:'音效',editable:true},
}},({asset,clock})=>{
  const attack = clock.from + clock.offset;
  const start = Math.max(clock.cutIn,attack);
  if (start >= clock.cutOut) return null;
  return {asset,start,end:clock.cutOut,trimBefore:start-attack,volume:clock.alpha};
});
