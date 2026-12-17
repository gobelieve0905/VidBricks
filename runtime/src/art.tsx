import {visual} from './component';
import {Tile,tint} from './components/Tile';
import {Title} from './components/Title';
import {Artwork} from './components/Artwork';
import {AgentSfx} from './components/AgentSfx';
import {register} from './contract.mjs';

const Backdrop = visual('Backdrop',1,{props:{},content:{}},()=>
  <div style={{position:'absolute',inset:0,background:'linear-gradient(160deg,#244066,#142139 72%)'}}/>);

const shape = (name:string, color:string) => visual(name,1,
  {props:{tint:{...tint,default:color}},content:{}},({props})=>
    <div style={{position:'absolute',inset:0,borderRadius:name==='Disc'?'50%':10,background:props.tint}}/>);

export const options = {background:'#111e30'};
export default register([Tile, Title, Artwork, AgentSfx, Backdrop,
  shape('Platform','#47688a'), shape('Group','#713e46'), shape('Disc','#fc876e')]);
