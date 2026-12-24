import {assetUrl} from './scene.mjs';

type Bounds={left:number,top:number,width:number,height:number};
type Input={row:{id:string,hitBox?:Bounds|null,hitAreas?:Bounds[]},input:object};
type Draw=(canvas:HTMLCanvasElement)=>void;
// A painter may split a complete, opaque bottom pass from its foreground.
// Its key must include every changing input of that pass. Never infer
// stability from layer IDs: arbitrary painters can use time or other layers.
type Base={key:string,draw:Draw,overlay:(canvas:HTMLCanvasElement,restore:(ctx:CanvasRenderingContext2D)=>void)=>void};
// Opt in only if draw uses the logical prepare dimensions and honours the
// incoming 2D transform (no physical pixel indexing or transform reset).
type Plan={draw:Draw,scalable?:boolean,hitAreas?:Record<string,Bounds[]>,bounds?:Record<string,Bounds|null>,staticBase?:Base};
const bases=new WeakMap<HTMLCanvasElement,{prepare:CanvasPrepare,key:string,width:number,height:number,pixels?:ImageData|null}>();

function drawPlan(canvas:HTMLCanvasElement,context:CanvasRenderingContext2D,prepare:CanvasPrepare,plan:Plan,cache:boolean){
  const base=cache&&plan.staticBase;
  const {width,height}=canvas;
  if(!base||!width||!height||width*height>4096*2160){
    bases.delete(canvas);
    return plan.draw(canvas);
  }
  let entry=bases.get(canvas);
  if(!entry||entry.prepare!==prepare||entry.key!==base.key||entry.width!==width||entry.height!==height){
    // Wait for a repeated key before paying for a readback.
    bases.set(canvas,{prepare,key:base.key,width,height});
    return plan.draw(canvas);
  }
  if(entry.pixels===null)return plan.draw(canvas);
  if(!entry.pixels){
    const result:unknown=base.draw(canvas);
    if(result instanceof Promise)return result;
    let pixels:ImageData|null=null;
    try{pixels=context.getImageData(0,0,width,height);}catch{ /* Fall back to the full painter. */ }
    if(pixels){
      for(let i=3;i<pixels.data.length;i+=4){
        if(pixels.data[i]!==255){pixels=null;break;}
      }
    }
    entry.pixels=pixels;
    context.reset();
  }
  const pixels=entry.pixels;
  if(!pixels)return plan.draw(canvas);
  return base.overlay(canvas,ctx=>ctx.putImageData(pixels,0,0));
}
export type CanvasPrepare=(args:{frame:number,fps:number,width:number,height:number,signal:AbortSignal,
  layers:object[],assetUrl:typeof assetUrl})=>Plan|Promise<Plan>;

// Each continuous run of a painter is one plane. A DOM layer or a different
// painter always starts another plane, preserving stacking and solo behavior.
export function planes<T extends {canvas?:boolean,render:unknown,row?:{fx?:unknown,blendMode?:string}}>(layers:T[]):T[][] {
  const groups:T[][]=[];
  for(const layer of layers) {
    const last=groups.at(-1);
    if(layer.canvas&&!layer.row?.fx&&!layer.row?.blendMode&&last?.[0].canvas&&!last[0].row?.fx&&!last[0].row?.blendMode&&last[0].render===layer.render)last.push(layer);
    else groups.push([layer]);
  }
  return groups;
}

export async function paintLayers(canvas:HTMLCanvasElement,prepare:CanvasPrepare,group:Input[],
    frame:number,fps:number,signal:AbortSignal,cache=false,frames=new Map<string,{url:string}>(),
    viewport?:{width:number,height:number,scale:number}) {
  // Load resources before taking ownership of the canvas. An old asynchronous
  // seek must not be able to draw on the newly selected frame.
  const {width,height}=viewport??canvas;
  const pending=new Set(group.map(l=>frames.get(l.row.id)?.url).filter(Boolean));
  if(pending.size)cache=false;
  const resolve=(file:string)=>{pending.delete(file);return assetUrl(file);};
  const plan=await prepare({frame,fps,width,height,layers:group.map(l=>l.input),assetUrl:resolve,signal});
  if(pending.size)throw Error('Canvas 组件未通过 assetUrl 读取动态图片');
  signal.throwIfAborted();
  if(typeof plan?.draw!=='function')throw Error('Canvas 组件需返回 draw');
  for(const {row} of group) {
    const areas=!cache&&plan.hitAreas?.[row.id];
    if(Array.isArray(areas))row.hitAreas=areas.filter(({left,top,width,height})=>
      [left,top,width,height].every(Number.isFinite)&&width>0&&height>0).map(({left,top,width,height})=>({left,top,width,height}));
    if(!plan.bounds||!Object.hasOwn(plan.bounds,row.id)){
      // Hit areas use composition coordinates. The editor first tests the
      // enclosing box, so a layer-local size may exclude remote particles.
      if(row.hitAreas?.length){
        let left=Infinity,top=Infinity,right=-Infinity,bottom=-Infinity;
        for(const area of row.hitAreas){
          left=Math.min(left,area.left);top=Math.min(top,area.top);
          right=Math.max(right,area.left+area.width);bottom=Math.max(bottom,area.top+area.height);
        }
        row.hitBox={left,top,width:right-left,height:bottom-top};
      }
      // An empty mask passes ordinary clicks through, but the context
      // menu must still be able to select the layer by its original box.
      continue;
    }
    const rect=plan.bounds[row.id];
    if(rect===null){row.hitBox=null;continue;}
    const {left,top,width:w,height:h}=rect;
    if(![left,top,w,h].every(Number.isFinite)||w<=0||h<=0)throw Error('无效 Canvas 选区 '+row.id);
    row.hitBox={left,top,width:w,height:h};
  }
  const scale=!cache&&plan.scalable===true&&viewport&&[.25,.5,.75].includes(viewport.scale)?viewport.scale:1;
  if(viewport){
    const w=Math.max(1,Math.round(width*scale)),h=Math.max(1,Math.round(height*scale));
    if(canvas.width!==w)canvas.width=w;
    if(canvas.height!==h)canvas.height=h;
    if(scale!==1||canvas.dataset.scaledPreview){
      canvas.style.width=scale===1?'':width+'px';
      canvas.style.height=scale===1?'':height+'px';
      if(scale===1)delete canvas.dataset.scaledPreview;
      else canvas.dataset.scaledPreview=String(scale);
    }
  }
  const context=canvas.getContext('2d');
  if(!context)throw Error('无法创建 Canvas 2D 绘制面');
  context.reset();
  if(scale!==1)context.scale(canvas.width/width,canvas.height/height);
  if(!cache&&canvas.dataset)canvas.dataset.singlePlane=String(group.length===1);
  const result:unknown=drawPlan(canvas,context,prepare,plan,cache);
  if(result instanceof Promise){
    void result.catch(()=>{});
    throw Error('请在准备阶段等待素材，draw 必须同步完成');
  }
}
