import {layerData} from '../../src/layers.mjs';
import {record,contentValue} from '../../src/content.mjs';
import {selectScene} from './scene.mjs';

export const formats=['9:16','4:5','1:1','16:9'];
export function preset(ratio,edge) {
  if(!formats.includes(ratio)||!Number.isSafeInteger(edge)||edge<128||edge>4096)throw Error('短边需要 128–4096 像素');
  const [a,b]=ratio.split(':').map(Number),min=Math.min(a,b);
  const step=Math.max(Math.ceil(64/min),Math.round(edge/min/2))*2;
  return {width:a*step,height:b*step};
}
function check(ok,message) {if(!ok)throw Error(message);}
export function checkFormat(item) {
  check([item.width,item.height].every(n=>Number.isSafeInteger(n)&&!(n%2)&&n>=128&&n<=4096),'宽高应为 128–4096 之间的偶数');
  check(Number.isFinite(item.safe??5)&&(item.safe??5)>=0&&(item.safe??5)<=35,'安全区应为 0–35%');
  return item;
}
export function checkRule(rule) {
  check(record(rule),'缺少画幅设置');
  const ranges={offsetX:[-4096,4096],offsetY:[-4096,4096],scale:[10,400],focusX:[0,100],focusY:[0,100],
    x:[0,100],y:[0,100],zoom:[100,400],width:[1,100],height:[1,100]};
  const choices={anchorX:['auto','left','center','right'],anchorY:['auto','top','center','bottom'],
    wrap:[true,false],fit:['cover','contain'],safe:[true,false]};
  for(const [key,value] of Object.entries(rule)) {
    const bounds=ranges[key];
    check(Object.hasOwn(ranges,key)?Number.isFinite(value)&&value>=bounds[0]&&value<=bounds[1]:
      Object.hasOwn(choices,key)&&choices[key].includes(value),'无效画幅设置 '+key);
  }
  return rule;
}
const limit=(n,lo,hi)=>lo>hi?(lo+hi)/2:Math.max(lo,Math.min(hi,n));
const round=Math.round;
const scaled=(n,factor)=>Math.round(n*factor*100)/100;
function scaleText(t,ratio,wrap) {
  if(!t)return t;
  function style(input) {
    const out={...input};
    for(const [k,min,max] of [['fontSize',4,1024],['letterSpacing',-50,200],['stroke',0,32],['shadowX',-100,100],['shadowY',-100,100],['shadowBlur',0,150]]) {
      if(out[k]!==undefined)out[k]=limit(scaled(out[k],ratio),min,max);
    }
    return out;
  }
  const base=style(t.style);
  if(wrap!==undefined)base.wrap=wrap;
  return {...t,style:base,runs:t.runs.map(run=>({...run,style:style(run.style)}))};
}

function adRoles(group,scene,w,h) {
  const u=Math.min(w,h),wide=w/h>=1.25;
  const open=!group.price&&!group.button,poster=group.product?.pivot[1]<group.title?.pivot[1]&&!wide;
  const media=Math.min(w*(wide?.405:.81),h*(wide?.68:open?.46:.39));
  const mx=wide?.728:.5,my=wide?.515:poster?(open?.37:.324):open?.614:.514;
  const column=wide?.267:.5,textWidth=wide?w*.414:w*.87;
  const buttonWidth=wide?Math.min(w*.38,h*.52):w*.62,buttonHeight=Math.min(u*.14,h*.086);
  const buttonX=wide?column-(textWidth-buttonWidth)/w/2:.5,buttonY=wide?.812:.9;
  const box=(x,y,width,height,align)=>({pivot:[w*x,h*y],size:[width,height],align});
  const label=(y,d)=>box(column,y,textWidth,h*d,wide?'left':'center');
  return {
    marker:box(wide?.087:.105,.069,.058*w,.009*u),
    index:box(wide?.152:.17,.069,.06*w,.05*h,'center'),
    brand:box(.679,.069,.51*w,.05*h,'right'),
    product:box(mx,my,media,media),field:box(mx,my,media*1.07,media*1.07),
    title:label(wide?.32:poster?(open?.746:.62):open?.19:.166,wide?.14:.105),
    body:label(wide?.46:poster?(open?.837:.707):open?.29:.25,wide?.085:.062),
    price:label(wide?.62:.795,wide?.135:.101),
    'button-base':box(buttonX,buttonY,buttonWidth,buttonHeight),
    button:box(buttonX,buttonY,buttonWidth*.9,buttonHeight*.8,'center')
  };
}
function axisPosition(anchor,offset,normal,total,extent) {
  if(['left','top'].includes(anchor))return extent/2+offset;
  if(['right','bottom'].includes(anchor))return total-extent/2-offset;
  return (anchor==='center'?total/2:normal)+offset;
}
function fontFit(node,text,box,ratio) {
  const font=node.typography?.style?.fontSize;
  if(!font||!text)return ratio;
  const units=Math.max(...text.split('\n').map(line=>[...line].reduce((n,c)=>n+(/[a-z0-9 .]/.test(c)?.6:/[A-Z]/.test(c)?.8:1),0)));
  return Math.min(ratio,box[1]/(font*1.27*text.split('\n').length),box[0]/(font*Math.max(1,units)*1.02));
}
export function adaptSize(doc,id,item) {
  const source=selectScene(doc.manifest,id);
  const {width:w,height:h,safe=5,rules={}}=checkFormat(item);
  const rx=w/source.width,ry=h/source.height,unit=Math.min(w,h)/Math.min(source.width,source.height);
  const sameDimensions=w===source.width&&h===source.height;
  const groups=new Map();
  for(const row of source.objects)if(row.role) {
    if(!groups.has(row.parentId))groups.set(row.parentId,{});
    groups.get(row.parentId)[row.role]=row;
  }
  const layouts=new Map([...groups].map(([key,group])=>[key,adRoles(group,source,w,h)]));
  const values=structuredClone(doc.values),edits=layerData(source,values).edits;
  function remapKeys(keys) {
    return keys?.map(k=>({...k,x:limit(scaled(k.x,rx),-4096,4096),y:limit(scaled(k.y,ry),-4096,4096)}));
  }
  function geometry(n) {
    if(n.audio)return n;
    const rule=checkRule(Object.hasOwn(rules,n.id)?rules[n.id]:{});
    const full=n.role==='background'||n.component==='Backdrop'||n.size?.[0]===source.width&&n.size?.[1]===source.height;
    const model=!sameDimensions&&n.role?layouts.get(n.parentId)?.[n.role]:undefined;
    const row={...n};
    const ratio=(rule.scale??100)/100;
    const pivot=model?.pivot??[n.pivot[0]*rx,n.pivot[1]*ry];
    const text=contentValue(values,n,'text');
    const wScale=full||text!==undefined?rx:Math.min(rx,ry);
    const hScale=full?ry:Math.min(rx,ry);
    let size=model?.size??(n.size?[n.size[0]*wScale,n.size[1]*hScale]:undefined);
    if(size||rule.width||rule.height) {
      const [a,b]=size??[w,h];
      size=row.size=[Math.max(1,round((rule.width?w*rule.width/100:a)*ratio)),
        Math.max(1,round((rule.height?h*rule.height/100:b)*ratio))];
    }
    const [width,height]=size??[0,0];
    const x=axisPosition(rule.anchorX,rule.offsetX??0,rule.x===undefined?pivot[0]:w*rule.x/100,w,width);
    const y=axisPosition(rule.anchorY,rule.offsetY??0,rule.y===undefined?pivot[1]:h*rule.y/100,h,height);
    const pad=full||n.group||rule.safe===false?0:safe/100;
    row.pivot=[x,y].map((v,i)=>{
      const dimension=i?h:w,margin=dimension*pad+(i?height:width)/2;
      return round(pad?limit(v,margin,dimension-margin):v);
    });
    if(n.keys)row.keys=remapKeys(n.keys);
    if(text!==undefined) {
      const supplied=n.typography??(rule.wrap!==undefined?{basis:text,style:{fontSize:28},runs:[]}:undefined);
      const factor=model?fontFit(n,text,row.size,unit):Math.min(rx,ry);
      if(supplied) {
        row.typography=scaleText(supplied,factor*ratio,rule.wrap);
        if(model?.align)row.typography.style.textAlign=model.align;
        if(model&&row.typography.style.fontSize)
          row.size[1]=Math.max(1,Math.ceil(row.typography.style.fontSize*(row.typography.style.lineHeight??1.25)*text.split('\n').length)+2);
      }
    }
    if(['Artwork','Video'].includes(n.component)) {
      row.crop={fit:rule.fit??'cover',x:rule.focusX??50,y:rule.focusY??50,zoom:rule.zoom??100};
    }
    return row;
  }
  const scene={...source,width:w,height:h,safeArea:safe,objects:source.objects.map(geometry)};
  const ids=new Set([...source.objects.map(n=>n.id),...Object.keys(edits)]);
  for(const key of ids) {
    const edit=edits[key];
    if(edit?.keys)edit.keys=remapKeys(edit.keys);
    if(edit?.pivot)edit.pivot=[round(edit.pivot[0]*rx),round(edit.pivot[1]*ry)];
    if(edit?.typography)edit.typography=scaleText(edit.typography,Math.min(rx,ry),rules[key]?.wrap);
    const offset=values.positions[key];
    if(offset)values.positions[key]=offset.map((v,i)=>limit(round(v*(i?ry:rx)),-4096,4096));
  }
  return {manifest:{...doc.manifest,compositions:doc.manifest.compositions.map(c=>c.id===id?scene:c)},values};
}
