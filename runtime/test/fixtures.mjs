export const tileA = 'cards:a:tile', tileB = 'cards:b:tile';
export const tint = value=>({op:'layer',id:tileB,value:{props:{tint:value}}});
export const shared = value=>({op:'component',id:'Tile',value:{tint:value}});
export const title = {op:'text',id:'scene:title',value:'夏日特惠'};
export const artwork = {op:'asset',id:'scene:artwork',value:'artwork/night.svg'};
export const audioScene = {id:'Sound',layerVersion:1,animationVersion:1,width:320,height:180,
  fps:30,duration:230,objects:[
    {id:'challenge',name:'Challenge',component:'Group',pivot:[160,90],group:true,
      from:0,to:62,animation:{exit:{type:'scaleOut',duration:11}},link:'exit'},
    {id:'fx',name:'Click',component:'AgentSfx',audio:true,parentId:'challenge',pivot:[0,0],related:true,
      anchor:'challenge',link:'exit',from:51,to:57,sync:'exit',
      content:{asset:{kind:'audio',default:'tap.wav',options:[{path:'tap.wav',name:'tap'}]}}}
  ]};
