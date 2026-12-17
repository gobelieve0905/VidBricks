import {sound} from '../component';

export const AgentSfx = sound('AgentSfx',1,{props:{},content:{
  asset:{type:'audio',label:'音效',editable:true},
}},({asset,clock})=>{
  const attack = clock.from + clock.offset;
  const start = Math.max(clock.cutIn,attack);
  if (start >= clock.cutOut) return null;
  return {asset,start,end:clock.cutOut,trimBefore:start-attack,volume:clock.alpha};
});

// Independent beds use the same half-open clock as action cues, without an anchor.
export const Music = sound('Music',1,{props:{
  loop:{type:'boolean',label:'循环',default:false,editable:true},
  trimBefore:{type:'number',label:'源偏移（帧）',default:0,range:[0,1000000],editable:true}
},content:{asset:{type:'audio',label:'配乐',editable:true}}},({asset,clock,props})=>{
  const attack = (clock.from??0)+clock.offset;
  const start = Math.max(clock.cutIn,attack);
  if (start>=clock.cutOut) return null;
  return {asset,start,end:clock.cutOut,trimBefore:start-attack+props.trimBefore,
    volume:clock.alpha,loop:props.loop};
});
