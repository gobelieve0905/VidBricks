import {visual} from '../component';

export const Title = visual('Title',1,{props:{},content:{
  text:{type:'text',label:'标题',editable:true},
  color:{type:'color',label:'文字颜色',editable:true},
}},({text,color,fontFamily})=>
  <div data-demo-title style={{color,textAlign:'center',fontSize:28,fontWeight:700,
    fontFamily:fontFamily??'system-ui',whiteSpace:'pre-wrap',overflow:'hidden',height:'100%'}}>{text}</div>);
