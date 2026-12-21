import fs from 'node:fs';
import path from 'node:path';
import {chime} from '../../test/legacy/runtime/creation.mjs';
import {templates} from '../src/effects.mjs';
import {listMedia} from '../media-library.mjs';
import {saveJson} from '../../src/files.mjs';

export const seed=173;
export const prompt='40 个自由漂浮的果冻球，拖动粉色磁铁，只吸同色，五球融合变大。禁止发射器、固定棋盘、同色消除。每球可独立编辑，保留来源和新对象，命中闪光和音效。若有 Q 弹则复用。';
export const settings={width:640,height:360,seconds:3,fps:30,count:1};
export function fixture(directory,old){
  const manifest=JSON.parse(fs.readFileSync(new URL('../../starter/vidbricks-project.json',import.meta.url)));
  delete manifest.art;delete manifest.components;delete manifest.componentVersions.Ribbon;
  manifest.compositions[0].objects=manifest.compositions[0].objects.slice(0,1);
  const values={positions:{},scales:{},landings:{},timing:{}};
  const folder=path.join(directory,'public');
  fs.mkdirSync(folder,{recursive:true});
  const colors=['#ff5290','#24cdc3','#ffaf42'];
  for(const [i,color] of colors.entries())fs.writeFileSync(path.join(folder,'gel-'+i+'.svg'),
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><radialGradient id="g" cx=".36" cy=".27" r=".76"><stop stop-color="white"/><stop offset=".4" stop-color="${color}"/><stop offset=".9" stop-color="${color}" stop-opacity=".68"/><stop offset="1" stop-color="white"/></radialGradient><circle cx="32" cy="32" r="31" fill="url(#g)"/><ellipse cx="20" cy="17" rx="6" ry="4" fill="white"/></svg>`);
  fs.writeFileSync(path.join(folder,'hit.wav'),chime('pop'));
  if(old){
    const layer={id:'launch',name:'发射器',component:'Shape',size:[60,80],pivot:[320,315],props:{tint:'#ffaa66',radius:12},from:0,to:90,scalable:true};
    manifest.compositions[0].objects.push(layer);
    manifest.componentVersions.Shape=1;
    manifest.resources={version:1,portable:[
      {name:'Q 弹',hash:'bounce',effect:templates[0]},
      {name:'旧泡泡射击',hash:'shooter',category:'gameplay',part:{root:layer.id,width:640,height:360,fps:30,start:0,assets:[],layers:[{layer}]}}
    ]};
  }
  saveJson(path.join(directory,'vidbricks-project.json'),manifest);
  saveJson(path.join(directory,'vidbricks-refine.json'),values);
  return {doc:{manifest,values},media:listMedia(directory,manifest),id:'LayeredScene',autoMedia:true,prompt,settings};
}

export function example(old,count=40,hit=60){
  let state=seed;
  const random=()=> (state=state*16807%2147483647)/2147483647;
  const objects=[{id:'sky',kind:'rectangle',size:[640,360],props:{tint:'#162346',radius:0}},
    {id:'float',name:'浮游',kind:'group'}];
  const ids=[],sources=[];
  for(let i=0;i<count;i++){
    const id='gel-'+(i+1),color=i%3,merge=color===0&&sources.length<5;
    ids.push(id);
    if(merge)sources.push(id);
    const cols=count>40?14:9,x=Math.round(34+i%cols*(570/(cols-1))+random()*12),y=Math.round(28+Math.floor(i/cols)*(280/Math.floor(count/cols))+random()*12);
    const end=merge?hit:90;
    const keys=Array.from({length:7},(_,j)=>{
      const f=Math.round(j*(end-1)/6),u=merge?Math.max(0,(f-18)/(hit-19))**2:0;
      return {f,x:Math.round((320-x)*u+9*Math.sin(i+f/15)*(1-u)),y:Math.round((180-y)*u+12*Math.cos(i+f/18)*(1-u))};
    });
    objects.push({id,parentId:'float',kind:'image',paths:[0,1,2].map(k=>'gel-'+(color+k)%3+'.svg'),size:count>40?[22,22]:[36,36],pivot:[x,y],keys,to:end});
  }
  objects.push({id:'magnet',kind:'text',text:'∪',color:'#ff5290',fontSize:64,size:[76,80],pivot:[320,212],keys:[{f:0,x:-280},{f:hit-1},{f:89}]},
    {id:'merged',kind:'image',path:'gel-0.svg',from:hit,size:[80,80],...(old?{effects:[{id:'bounce'}]}:{})},
    {id:'spark',kind:'text',text:'✦',pivot:[354,150],size:[36,36],from:hit,to:hit+14,motion:{opacity:'100-100*t',y:'-20*t'}},
    {id:'sound',kind:'audio',path:'hit.wav',from:hit,to:hit+15});
  const tracks=objects.filter(row=>ids.includes(row.id)||row.id==='merged').map(row=>{
    const states=(row.keys??[{f:hit}]).map(({f,x=0,y=0})=>({f,position:[(row.pivot?.[0]??320)+x,(row.pivot?.[1]??180)+y]}));
    delete row.keys;
    return {id:row.id,states};
  });
  return {name:'磁力融合',objects,editableSets:[{name:'果冻球',count,ids}],
    simulation:{unit:'frame',objects:tracks,events:[{id:'fusion',f:hit,sources,result:'merged',targets:['spark','sound']}]}};
}

// Each variant is a complete, compilable scene. The host never gets a list
// of authorized fields or a rationale from this simulated author.
export function revisionCase(variant='base'){
  const p=example(false);
  if(variant!=='mixed')p.objects.push({id:'bgm',kind:'audio',path:'hit.wav',from:0,to:90});
  if(['size','mixed'].includes(variant))p.objects.find(n=>n.id==='gel-23').size=[52,52];
  if(variant==='mixed'){
    p.objects.find(n=>n.id==='sky').props.tint='#ff0000';
    p.objects.find(n=>n.id==='gel-23').pivot=[100,100];
  }
  if(variant==='four'){
    const id=p.simulation.events[0].sources.pop();
    const n=p.objects.find(n=>n.id===id);
    n.to=90;
    p.simulation.objects.find(n=>n.id===id).states=[{f:0,position:n.pivot},{f:89,position:[n.pivot[0]+8,n.pivot[1]+15]}];
  }
  return p;
}

// A missing fixture must never select studioAgent's default provider.
export function offlineReply(respond){
  if(typeof respond!=='function')throw Error('未配置离线响应');
  return async args=>{
    const answer=await respond(args);
    if(typeof answer!=='string'||!answer.trim())throw Error('缺少离线响应');
    return answer;
  };
}
