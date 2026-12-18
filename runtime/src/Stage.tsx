import {fitText} from './text-fit.mjs';
import {textParts,textBoxCSS,textSpanCSS} from '../../src/typography.mjs';
import type {CSSProperties} from 'react';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import type {ComponentType} from 'react';
import {barriers,inspect,soundReady,textReady} from './ready';
import {assetUrl} from './scene.mjs';
import type {Cue} from './component';
import {planes,paintLayers,type CanvasPrepare} from './canvas-layers';

type Layer = {
  row:{fx?:{transform:string,filter:string,opacity:number,overlays:CSSProperties[]},id:string,time:number,alpha:number,animation?:{enter?:{type:string},exit?:{type:string}},typography?:object,fitSize?:number,font?:string,tr:{pivot:number[],scale:number}},
  input:{width:number,height:number,asset?:string,text?:string,color?:string,mediaFrame?:number,crop?:{zoom:number}},
} & ({canvas:true,render:CanvasPrepare}|{canvas?:false,render:ComponentType<Record<string,unknown>>});
type Frame = {visuals:Layer[],cues:(Cue & {id:string})[]};
type Config = {width:number,height:number,fps:number,mode:'preview'|'export'|'check',
  background?:string,timeoutMs:number,live?:()=>boolean};

export function createStage(container:HTMLElement,config:Config) {
  let renderError:unknown;
  const root = createRoot(container,{onUncaughtError:error=>{renderError=error;}});
  const families = new Map<string,string>();
  let current:AbortController|undefined;

  return async (frame:number,evaluate:()=>Frame)=>{
    const {width,height,fps,mode,background,timeoutMs} = config;
    current?.abort(Error('定位已被替代'));
    const request = current = new AbortController();
    const {signal} = request;
    delete document.body.dataset.frame;
    // Keep the last decoded video visible between live playback seeks.
    // Still captures must never expose a partially ready frame.
    const live=mode==='preview' && config.live?.();
    if (!live) container.style.visibility='hidden';
    const {wait,finish} = barriers(signal,timeoutMs);
    try {
      const {visuals,cues} = evaluate();
      const groups=planes(visuals);
      const layers = groups.map(([{row,render:Part,input,canvas}])=>{
        if(canvas&&row.fx){
          const [x,y]=row.tr.pivot,w=input.width*row.tr.scale,h=input.height*row.tr.scale;
          return <div key={'fx/'+row.id} data-layer={row.id} style={{position:'absolute',inset:0,
            transformOrigin:x+'px '+y+'px',transform:row.fx.transform,filter:row.fx.filter,opacity:row.fx.opacity}}>
            <canvas data-frame-surface="" width={width} height={height} style={{display:'block'}}/>
            <div style={{position:'absolute',left:x-w/2,top:y-h/2,width:w,height:h}}>
              {row.fx.overlays.map((style,i)=><i key={i} style={{position:'absolute',pointerEvents:'none',...style}}/>)}
            </div>
          </div>;
        }
        if(canvas)return <canvas key={'canvas/'+row.id} data-layer={row.id} data-frame-surface=""
          width={width} height={height} style={{position:'absolute',inset:0,display:'block'}}/>;
        const [x,y] = row.tr.pivot;
        const {width:w,height:h} = input;
        if (row.font && !families.has(row.font)) families.set(row.font,'VidBricksFont'+families.size);
        const props = {...input,frame,fps,mode,fontFamily:row.font?families.get(row.font):undefined,
          assetUrl:input.asset?assetUrl(input.asset):undefined,
          waitUntil:(name:string,task:Promise<unknown>)=>wait(row.id,name,task)};
        // A promoted scaling layer can reuse a raster at a previous scale.
        // Keep the stable opacity surface only for pure fades at native size.
        const fadeOnly=row.animation && row.tr.scale===1 && row.animation.enter?.type!=='scaleIn' && row.animation.exit?.type!=='scaleOut';
        const rich=row.typography&&input.text!==undefined?textParts(row.typography,input.text,input.color,props.fontFamily):null;
        return <div key={row.id} data-layer={row.id} style={{position:'absolute',width:w,height:h,
          left:x-w/2,top:y-h/2,transform:'scale('+row.tr.scale+') '+(row.fx?.transform??''),filter:row.fx?.filter,opacity:row.alpha*(row.fx?.opacity??1),
          overflow:input.crop?'hidden':undefined,willChange:fadeOnly?'opacity':undefined}}>
          {rich?<div data-demo-title data-rich data-review={rich.review||undefined} style={textBoxCSS(rich.base,!!row.fitSize) as CSSProperties}>
            {rich.parts.map((part,i)=><span key={i} style={textSpanCSS(part.style,!!row.fitSize) as CSSProperties}>{part.text}</span>)}
          </div>:<Part {...props}/>}
          {row.fx?.overlays.map((style,i)=><i key={i} style={{position:'absolute',pointerEvents:'none',...style}}/>)}
        </div>;
      });
      renderError=undefined;
      flushSync(()=>root.render(<div style={{position:'relative',width,height,overflow:'hidden',
        background:mode==='check'?'transparent':background}}>{layers}</div>));
      if (renderError) throw renderError;
      const elements = container.querySelectorAll<HTMLElement>(':scope > div > [data-layer]');
      if (elements.length!==groups.length) throw Error('画面提交失败');
      elements.forEach((element,index)=>{
        const group=groups[index];
        const {row,input,render,canvas}=group[0];
        if(canvas){
          const surface=row.fx?element.firstElementChild:element;
          if(!(surface instanceof HTMLCanvasElement))throw Error('缺少 Canvas 绘制面');
          wait(row.id,'Canvas',paintLayers(surface,render,group,frame,fps,signal));
          return;
        }
        inspect(element,input.mediaFrame??row.time,fps,signal,(name,task)=>wait(row.id,name,task));
        if (input.text!==undefined || row.font) {
          wait(row.id,row.font??'系统字体',textReady((element.firstElementChild??element) as HTMLElement,
            row.font,row.font?families.get(row.font):undefined));
        }
      });
      if (!live) for (const cue of cues) {
        const seconds = (frame-cue.start+cue.trimBefore)/fps;
        wait(cue.id,cue.asset,soundReady(cue.id,assetUrl(cue.asset),seconds,signal,cue.loop));
      }
      await finish();
      signal.throwIfAborted();
      wait('Stage','字体',document.fonts.ready);
      await finish();
      signal.throwIfAborted();
      elements.forEach((element,index)=>{
        const {row,input}=groups[index][0];
        const box=element.firstElementChild;
        if(row.fitSize&&box instanceof HTMLElement&&box.hasAttribute('data-rich'))
          fitText(box,row.fitSize,JSON.stringify([input.width,input.height,input.text,row.font,row.typography]));
      });
      container.style.visibility='visible';
      document.body.dataset.frame=String(frame);
      return {frame,cues,layers:visuals.map(v=>v.row.id)};
    } catch (error) {
      if (current===request) container.style.visibility='hidden';
      request.abort(error);
      await finish().catch(()=>{});
      throw error;
    }
  };
}
