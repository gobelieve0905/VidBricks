import {visual,cropStyle} from './component';
import {Tile,tint} from './components/Tile';
import {Title} from './components/Title';
import {Artwork} from './components/Artwork';
import {AgentSfx,Music} from './components/AgentSfx';
import {register} from './contract.mjs';

const Video = visual('Video',1,{props:{
  volume:{type:'number',label:'原声音量（%）',default:100,range:[0,100],editable:true},
  trimBefore:{type:'number',label:'源偏移（帧）',default:0,range:[0,1000000],editable:true}
},content:{
  asset:{type:'video',label:'视频',editable:true},
}},({assetUrl,crop})=><video muted playsInline preload="auto" src={assetUrl}
  style={cropStyle(crop)}/>);

const Backdrop = visual('Backdrop',1,{props:{},content:{}},()=>
  <div style={{position:'absolute',inset:0,background:'linear-gradient(160deg,#244066,#142139 72%)'}}/>);

const shape = (name:string, color:string) => visual(name,1,
  {props:{tint:{...tint,default:color}},content:{}},({props})=>
    <div style={{position:'absolute',inset:0,borderRadius:name==='Disc'?'50%':10,background:props.tint}}/>);

const Shape = visual('Shape',1,{props:{
  tint:{...tint,default:'#F47D46'},radius:{type:'number',label:'圆角（%）',default:5,range:[0,50],editable:true},
  stroke:{type:'color',label:'描边颜色',default:'#FFFFFF',editable:true},
  strokeWidth:{type:'number',label:'描边宽度（px）',default:0,range:[0,4096],editable:true}
},content:{}},({props})=>
  // A zero-blur inset follows the corner radius and never changes the
  // layer's bounds, even for strokes wider than half the shorter side.
  <div style={{position:'absolute',inset:0,borderRadius:props.radius+'%',background:props.tint,
    boxShadow:props.strokeWidth>0?`inset 0 0 0 ${props.strokeWidth}px ${props.stroke}`:undefined}}/>);

export const options = {background:'#111e30'};
export default register([Shape, Tile, Title, Artwork, AgentSfx, Music, Video, Backdrop,
  shape('Platform','#47688a'), shape('Group','#713e46'), shape('Disc','#fc876e')]);
