import {visual} from '../component';

export const Artwork = visual('Artwork',1,{props:{},content:{
  asset:{type:'image',label:'图片',editable:true},
}},({asset,assetUrl})=>
  <img data-demo-artwork src={assetUrl??'/'+asset} style={{width:'100%',height:'100%',objectFit:'cover',borderRadius:10}}/>);
