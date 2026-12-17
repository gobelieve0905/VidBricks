import {visual} from '../component';

export const tint = {type:'color', label:'填充色', default:'#ffc45e', editable:true} as const;

export const Tile = visual('Tile',1,{props:{tint},content:{}},({event,time,props})=>{
  const lit = event && time >= event.frame;
  return <div style={{position:'absolute', inset:0, borderRadius:10,
    background:lit ? '#fff2cc' : props.tint}}/>;
});
