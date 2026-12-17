import {visual,cropStyle} from '../component';

export const Artwork = visual('Artwork',1,{props:{},content:{
  asset:{type:'image',label:'图片',editable:true},
}},({asset,assetUrl,crop})=>
  <img data-demo-artwork src={assetUrl??'/'+asset} style={{...cropStyle(crop),borderRadius:10}}/>);
