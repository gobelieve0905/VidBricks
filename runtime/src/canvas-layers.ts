import {assetUrl} from './scene.mjs';

type Bounds={left:number,top:number,width:number,height:number};
type Input={row:{id:string,hitBox?:Bounds|null},input:object};
type Plan={draw:(canvas:HTMLCanvasElement)=>void,bounds?:Record<string,Bounds|null>};
export type CanvasPrepare=(args:{frame:number,fps:number,width:number,height:number,signal:AbortSignal,
  layers:object[],assetUrl:typeof assetUrl})=>Plan|Promise<Plan>;

// Each continuous run of a painter is one plane. A DOM layer or a different
// painter always starts another plane, preserving stacking and solo behavior.
export function planes<T extends {canvas?:boolean,render:unknown,row?:{fx?:unknown}}>(layers:T[]):T[][] {
  const groups:T[][]=[];
  for(const layer of layers) {
    const last=groups.at(-1);
    if(layer.canvas&&!layer.row?.fx&&last?.[0].canvas&&!last[0].row?.fx&&last[0].render===layer.render)last.push(layer);
    else groups.push([layer]);
  }
  return groups;
}

export async function paintLayers(canvas:HTMLCanvasElement,prepare:CanvasPrepare,group:Input[],
    frame:number,fps:number,signal:AbortSignal) {
  // Load resources before taking ownership of the canvas. An old asynchronous
  // seek must not be able to draw on the newly selected frame.
  const {width,height}=canvas;
  const plan=await prepare({frame,fps,width,height,layers:group.map(l=>l.input),assetUrl,signal});
  signal.throwIfAborted();
  if(typeof plan?.draw!=='function')throw Error('Canvas 组件需返回 draw');
  for(const {row} of group) {
    if(!plan.bounds||!Object.hasOwn(plan.bounds,row.id))continue;
    const rect=plan.bounds[row.id];
    if(rect===null){row.hitBox=null;continue;}
    const {left,top,width:w,height:h}=rect;
    if(![left,top,w,h].every(Number.isFinite)||w<=0||h<=0)throw Error('无效 Canvas 选区 '+row.id);
    row.hitBox={left,top,width:w,height:h};
  }
  const context=canvas.getContext('2d');
  if(!context)throw Error('无法创建 Canvas 2D 绘制面');
  context.reset();
  const result:unknown=plan.draw(canvas);
  if(result instanceof Promise){
    void result.catch(()=>{});
    throw Error('请在准备阶段等待素材，draw 必须同步完成');
  }
}
