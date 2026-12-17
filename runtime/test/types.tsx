import {visual} from '../src/component';

// These assertions must fail compilation if a component input widens to any.
visual('Example',1,{
  props:{size:{type:'number',default:1,editable:true,label:'字号'}},
  content:{text:{type:'text',editable:true,label:'文案'}},
},input=>{
  const size:number = input.props.size;
  const text:string = input.text;
  // @ts-expect-error size is numeric
  const wrong:string = input.props.size;
  // @ts-expect-error only declared property keys may be read
  input.props.tint;
  // @ts-expect-error no asset slot was declared
  input.asset;
  // @ts-expect-error frame inputs are read-only
  input.props.size = 3;
  return <span style={{fontSize:size}}>{text}</span>;
});
