import {visual} from '../component';

export const Artwork = visual('Artwork',1,{props:{},content:{
  asset:{type:'image',label:'图片',editable:true},
}},({asset})=>
  <img data-demo-artwork src={'/'+asset} style={{width:'100%',height:'100%',objectFit:'cover',borderRadius:10}}/>);
