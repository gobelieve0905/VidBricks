import {fitText} from './text-fit.mjs';
import {textParts,textBoxCSS,textSpanCSS} from '../../src/typography.mjs';
import type {CSSProperties} from 'react';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import type {ComponentType} from 'react';
import {frameReady,inspect,soundReady,textReady} from './ready';
import {previewSlots,exportSlots} from './preview-buffer';
import {frameDecoder,paintInputs} from './media-frames';
import builtins from './art';
import {videoProxies} from './video-proxy';
import {assetUrl,frameUrl,mediaStyle} from './scene.mjs';
import type {Cue} from './component';
import {planes,paintLayers,type CanvasPrepare} from './canvas-layers';

type Layer = {
  row:{component?:string,blendMode?:CSSProperties['mixBlendMode'],mediaOverride?:boolean,fx?:{transform:string,filter:string,opacity:number,overlays:CSSProperties[]},id:string,time:number,alpha:number,animation?:{enter?:{type:string},exit?:{type:string}},typography?:object,fitSize?:number,font?:string,tr:{pivot:number[],scale:number,scaleX?:number,scaleY?:number,matrix?:number[]}},
  input:{props?:object,time?:number,event?:{frame:number},width:number,height:number,asset?:string,text?:string,color?:string,mediaFrame?:number,crop?:{zoom:number}},
} & ({canvas:true,render:CanvasPrepare}|{canvas?:false,render:ComponentType<Record<string,unknown>>});
type Frame = {visuals:Layer[],cues:(Cue & {id:string})[]};
type Config = {width:number,height:number,fps:number,mode:'preview'|'export'|'check',
  frames?:[string,Blob][],background?:string,timeoutMs:number,live?:()=>boolean,scrubbing?:boolean,previewScale?:number,profile?:boolean,
  upcoming?:number[],videoSample?:(id:string,at:number)=>{mediaFrame:number,asset?:string}|undefined};

export function createStage(container:HTMLElement,config:Config) {
  const decoder=frameDecoder(config.mode==='preview'&&!!config.live);
  const proxies=videoProxies();
  let epoch={};
  type StaticLayers=Map<string,{key:string,node:React.ReactElement}>;
  let retained:StaticLayers=new Map();
  let renderError:unknown;
  const root = createRoot(container,{onUncaughtError:error=>{renderError=error;}});
  const families = new Map<string,string>();
  const probes=config.mode==='export'?new Map<string,HTMLImageElement>():undefined;
  let current:AbortController|undefined;

  // Keep decoder reuse bounded to the first built-in video layer.
  type BufferState={id:string,asset?:string,frame:number,time:number,slot:number,next?:HTMLVideoElement,slots:number[],elements:Map<number,HTMLVideoElement>};
  let previous:BufferState|undefined;
  // Warm a paused decoder without changing the displayed frame or its audio.
  // Never touch the active element. Promotion still goes through inspect().
  function preseek(evaluate:(id:string)=>{mediaFrame:number,asset?:string}|undefined,jump?:number){
    const state=previous;
    if(config.mode!=='preview'||config.live?.()||!state||state.slots.length<2)return;
    // On direct jumps follow the same eviction policy as render(). A free
    // slot, a sequential step or an unfinished scrub must not evict a hit.
    if(jump!==undefined&&(state.slots.length<3||jump===state.frame+1||
      state.elements.get(state.slot)?.seeking))return;
    const target=evaluate(state.id);
    if(target?.mediaFrame===undefined||target.asset!==state.asset)return;
    const seconds=(target.mediaFrame+0.25)/config.fps;
    const spare=state.elements.get(state.slots.at(-1)!);
    if(!spare||spare.error||spare.readyState<1||!(seconds>=0&&seconds<spare.duration))return;
    for(const v of state.elements.values()){
      if(!v.error&&Math.abs(v.currentTime-seconds)<=1e-6)return;
    }
    spare.currentTime=seconds;
  }
  const render=async (frame:number,evaluate:()=>Frame)=>{
    const {width,height,fps,mode,background,timeoutMs} = config;
    const started=performance.now();
    const scale=mode==='preview'&&config.live?config.previewScale??1:1;
    current?.abort(Error('定位已被替代'));
    const request = current = new AbortController();
    const {signal} = request;
    delete document.body.dataset.frame;
    // Keep the last decoded video visible between live playback seeks.
    // Still captures must never expose a partially ready frame.
    const live=mode==='preview' && config.live?.();
    const scrubbing=mode==='preview'&&!!config.live&&config.scrubbing;
    if (!live&&!scrubbing) container.style.visibility='hidden';
    const {wait,finish,layer,publish} = frameReady(signal,timeoutMs);
    const urls=new Map<string,ReturnType<typeof frameUrl>>();
    try {
      const {visuals:raw,cues} = evaluate();
      const sampled=performance.now();
      let visuals=raw;
      if(raw.some(v=>v.row.mediaOverride&&v.input.mediaFrame!==undefined)){
        const next=config.upcoming?.[0];
        const frames=config.frames??await (mode==='export'&&config.upcoming?
          decoder.exportSample(raw,fps,signal,timeoutMs,id=>next===undefined?undefined:config.videoSample?.(id,next)):
          decoder.sample(raw,fps,signal,timeoutMs,scale));
        signal.throwIfAborted();
        visuals=paintInputs(raw,frames,urls);
      }else decoder.close();
      const prepared=performance.now();
      const groups=planes(visuals);
      const video=groups.find(([l])=>l.input.mediaFrame!==undefined)?.[0];
      const last=previous;
      previous=undefined;
      const nextLayers:StaticLayers=new Map();
      let reusedLayers=0;
      let warm:undefined|(()=>void);
      const layers = groups.map(([{row,render:Part,input,canvas}])=>{
        const mixBlendMode=row.blendMode;
        if(canvas&&row.fx){
          const [x,y]=row.tr.pivot,sx=row.tr.scaleX??row.tr.scale,sy=row.tr.scaleY??row.tr.scale,w=input.width*sx,h=input.height*sy;
          return <div key={'fx/'+row.id} data-layer={row.id} style={{position:'absolute',inset:0,
            mixBlendMode,transformOrigin:x+'px '+y+'px',transform:row.fx.transform,filter:row.fx.filter,opacity:row.fx.opacity}}>
            <canvas data-frame-surface="" width={width} height={height} style={{display:'block'}}/>
            <div style={{position:'absolute',left:x-w/2,top:y-h/2,width:w,height:h}}>
              {row.fx.overlays.map((style,i)=><i key={i} style={{position:'absolute',pointerEvents:'none',...style}}/>)}
            </div>
          </div>;
        }
        if(canvas)return <canvas key={'canvas/'+row.id} data-layer={row.id} data-frame-surface=""
          width={width} height={height} style={{position:'absolute',inset:0,display:'block',mixBlendMode}}/>;
        const [x,y] = row.tr.pivot;
        const {width:w,height:h} = input;
        if (row.font && !families.has(row.font)) families.set(row.font,'VidBricksFont'+families.size);
        // Compare only the values read by these specific pure renderers.
        // Custom implementations can read the clock, anchors or arbitrary state.
        const builtin=mode==='preview'&&config.live&&row.component&&
          builtins.get(row.component)?.render===Part;
        let signature:string|undefined;
        if(builtin&&!row.mediaOverride&&input.mediaFrame===undefined&&
          ['Backdrop','Platform','Disc','Group','Shape','Tile','Title','Artwork'].includes(row.component!)){
          signature=JSON.stringify([row.component,row.tr,row.alpha,row.fx,mixBlendMode,row.animation,
            row.typography,row.fitSize,row.font,w,h,input.text,input.color,input.asset,input.crop,input.props,
            input.event&&input.time!>=input.event.frame]);
          const old=retained.get(row.id);
          if(old?.key===signature){
            nextLayers.set(row.id,old);reusedLayers++;
            return old.node;
          }
        }
        const props = {...input,frame,fps,mode,layerId:row.id,fontFamily:row.font?families.get(row.font):undefined,
          assetUrl:input.asset?assetUrl(input.asset):undefined,
          waitUntil:layer(row.id)};
        // A promoted scaling layer can reuse a raster at a previous scale.
        // Keep the stable opacity surface only for pure fades at native size.
        const sx=row.tr.scaleX??row.tr.scale,sy=row.tr.scaleY??row.tr.scale;
        const affine=Array.isArray(row.tr.matrix)&&Math.abs(sx-sy)>1e-8;
        const matrix=affine?`matrix(${row.tr.matrix!.join(',')},0,0)`:undefined;
        const fadeOnly=row.animation && sx===1 && sy===1 && row.animation.enter?.type!=='scaleIn' && row.animation.exit?.type!=='scaleOut';
        const rich=row.typography&&input.text!==undefined?textParts(row.typography,input.text,input.color,props.fontFamily):null;
        let buffered;
        if(video?.row===row&&mode!=='check'&&input.mediaFrame!==undefined){
          const time=input.mediaFrame;
          const same=last?.id===row.id&&last.asset===input.asset;
          const step=same?time-last.time:0;
          const upcoming=mode==='export'&&row.component==='Video'&&
            builtins.get(row.component)?.render===Part&&config.videoSample?config.upcoming:undefined;
          const editor=mode==='preview'&&!!config.live;
          const forward=!editor&&!upcoming&&same&&frame===last.frame+1&&(step===0||step===1);
          const count=mode==='export'?3:2;
          let slot=same?last.slot:0;
          if(forward&&step===1&&last.next&&!last.next.error)slot=last.slots[1];
          // Paused preview keeps up to three recent source positions on
          // the first video. A hit still passes the normal readiness barrier.
          const revisit=mode==='preview'&&!live&&same&&!forward;
          let slots=forward?[slot,...Array.from({length:count-1},(_,i)=>(slot+i+1)%count)]:[slot];
          let ahead:number|undefined;
          let offsets:number[]|undefined;
          if(upcoming){
            ({slot,slots,offsets}=exportSlots(same?last:undefined,time,fps,upcoming,at=>{
              const sample=config.videoSample?.(row.id,at);
              return sample?.asset===input.asset?sample?.mediaFrame:undefined;
            }));
          }else if(editor){
            ({slot,slots,ahead}=previewSlots(same?last:undefined,frame,time,fps,!!live,at=>{
              const sample=config.videoSample?.(row.id,at);
              return sample?.asset===input.asset?sample?.mediaFrame:undefined;
            }));
          }else if(revisit){
            const hit=last.slots.find(key=>{
              const v=last.elements.get(key);
              return v&&!v.error&&(v.seeking||v.readyState>=2)&&Math.abs(v.currentTime-(time+0.25)/fps)<1e-6;
            });
            // Supersede unfinished seeks in place rather than launching
            // additional decoders during a fast scrub.
            const current=last.elements.get(slot);
            const reuse=current?.seeking||!current||current.readyState<2;
            const free=[0,1,2].find(key=>!last.slots.includes(key));
            slot=hit??(reuse?slot:free??last.slots[2]);
            slots=[slot,...last.slots.filter(key=>key!==slot)];
            // On an unanticipated jump, begin the actual seek before
            // React reconciliation and timeline layout, even without hover.
            const decoder=last.elements.get(slot);
            const target=(time+0.25)/fps;
            if(!hit&&decoder&&!decoder.error&&decoder.readyState>=1&&target>=0&&target<decoder.duration){
              decoder.currentTime=target;
            }
          }
          const state:BufferState={id:row.id,asset:input.asset,frame,time,slot,slots,elements:new Map()};
          previous=state;
          // Proxies are exclusive to interactive reduced preview. A pause,
          // full-quality seek, audit or export still samples the source itself.
          const proxyable=builtin&&row.component==='Video'&&props.assetUrl&&
            (scrubbing||live)&&scale<1;
          const seconds=(time+.25)/fps;
          const cached=proxyable?proxies.read(props.assetUrl!,seconds):undefined;
          const native=same?last.elements.get(slot):undefined;
          const ready=native&&!native.seeking&&!native.error&&native.readyState>=2&&
            Math.abs(native.currentTime-seconds)<=1e-6;
          const proxy=ready?undefined:cached;
          if(proxyable&&!cached)warm=()=>{
            const clip=state.elements.get(slot);
            if(clip)proxies.warm(clip,seconds);
          };
          const clips=slots.map((key,offset)=>{
            const preload=offsets?offsets[offset]||undefined:editor?(offset===slots.length-1?ahead:undefined):forward&&offset||undefined;
            return <div key={key} style={{display:offset||proxy?'none':'contents'}} data-vb-ahead={preload}
              data-vb-held={!preload&&(offset||!!proxy)||undefined}
              ref={node=>{
                const v=node?.querySelector('video');
                if(v)state.elements.set(key,v);
                if(forward&&offset===1)state.next=v??undefined;
              }}>
              <Part {...props}/>
            </div>;
          });
          buffered=<>{clips}{proxy&&<canvas data-vb-proxy="" width={proxy.width} height={proxy.height}
            style={mediaStyle(input.crop)} ref={node=>{node?.getContext('2d')?.drawImage(proxy,0,0);}}/>}</>;
        }
        const node=<div key={row.id} data-layer={row.id} style={{position:'absolute',width:w,height:h,
          left:x-w/2,top:y-h/2,mixBlendMode,transform:(matrix??('scale('+sx+','+sy+')'))+' '+(row.fx?.transform??''),filter:row.fx?.filter,opacity:row.alpha*(row.fx?.opacity??1),
          overflow:input.crop?'hidden':undefined,willChange:fadeOnly?'opacity':undefined}}>
          {rich?<div data-demo-title data-rich data-review={rich.review||undefined} style={textBoxCSS(rich.base,!!row.fitSize) as CSSProperties}>
            {rich.parts.map((part,i)=><span key={i} style={textSpanCSS(part.style,!!row.fitSize) as CSSProperties}>{part.text}</span>)}
          </div>:buffered??<Part {...props}/>}
          {row.fx?.overlays.map((style,i)=><i key={i} style={{position:'absolute',pointerEvents:'none',...style}}/>)}
        </div>;
        if(signature)nextLayers.set(row.id,{key:signature,node});
        return node;
      });
      renderError=undefined;
      const committing=performance.now();
      flushSync(()=>root.render(<div style={{position:'relative',width,height,overflow:'hidden',
        background:mode==='check'?'transparent':background}}>{layers}</div>));
      const committed=performance.now();
      if (renderError) throw renderError;
      const elements = container.querySelectorAll<HTMLElement>(':scope > div > [data-layer]');
      if (elements.length!==groups.length) throw Error('画面提交失败');
      elements.forEach((element,index)=>{
        const group=groups[index];
        const {row,input,render,canvas}=group[0];
        if(canvas){
          const surface=row.fx?element.firstElementChild:element;
          if(!(surface instanceof HTMLCanvasElement))throw Error('缺少 Canvas 绘制面');
          layer(row.id)('Canvas',paintLayers(surface,render,group,frame,fps,signal,mode==='export',urls,{width,height,scale,interactiveEpoch:live||scrubbing?epoch:undefined}));
          return;
        }
        const frameSource=urls.get(row.id)?.url;
        if(frameSource){
          const used=Array.from(element.querySelectorAll('img, image')).some(node=>
            node.getAttribute('src')===frameSource||node.getAttribute('href')===frameSource||
            node.getAttribute('xlink:href')===frameSource);
          if(!used){
            const styled=Array.from(element.querySelectorAll<HTMLElement>('[style]')).some(node=>
              node.style.backgroundImage.includes(frameSource)||node.style.maskImage.includes(frameSource));
            if(!styled)throw Error(row.id+' · 组件未使用动态图片');
            const image=new Image();
            image.src=frameSource;
            layer(row.id)('CSS image',image.decode());
          }
        }
        inspect(element,input.mediaFrame??row.time,fps,signal,layer(row.id),probes);
        if (input.text!==undefined || row.font) {
          wait(row.id,row.font??'系统字体',textReady((element.firstElementChild??element) as HTMLElement,
            row.font,row.font?families.get(row.font):undefined));
        }
      });
      // Export mixes audio in the host and only consumes these frames visually.
      // Do not seek an HTMLAudioElement for every frame when its samples are
      // already supplied by the independent lossless PCM mix.
      if (!live && !scrubbing && mode!=='export') for (const cue of cues) {
        const seconds = (frame-cue.start+cue.trimBefore)/fps;
        wait(cue.id,cue.asset,soundReady(cue.id,assetUrl(cue.asset),seconds,signal,cue.loop));
      }
      await publish();
      elements.forEach((element,index)=>{
        const {row,input}=groups[index][0];
        const box=element.firstElementChild;
        if(row.fitSize&&box instanceof HTMLElement&&box.hasAttribute('data-rich'))
          fitText(box,row.fitSize,JSON.stringify([input.width,input.height,input.text,row.font,row.typography]));
      });
      retained=nextLayers;
      warm?.();
      container.style.visibility='visible';
      document.body.dataset.frame=String(frame);
      return {frame,cues,...(reusedLayers?{reusedLayers}:{}),layers:visuals.map(v=>v.row.id),...(mode==='export'&&families.size?{families:[...families]}:{}),...(mode==='export'&&config.profile?{timings:{
        sampleMs:sampled-started,mediaInputMs:prepared-sampled,layerPlanMs:committing-prepared,
        commitMs:committed-committing,readyMs:performance.now()-committed}}:{})};
    } catch (error) {
      if (current===request) container.style.visibility='hidden';
      request.abort(error);
      await finish().catch(()=>{});
      throw error;
    }finally{for(const entry of urls.values())entry.release();}
  };
  return Object.assign(render,{preseek,resetMedia(){epoch={};retained.clear();proxies.reset();previous=undefined;decoder.close();}});
}
