import React, {useLayoutEffect, useState} from 'react';
import {AbsoluteFill, Composition, Img, registerRoot, staticFile, useCurrentFrame, useRemotionEnvironment} from 'remotion';
import {positionPreview, subscribeToPositionDraft} from 'remotion-studio-agent/position';
import {transformTarget} from 'remotion-studio-agent/transform';
import {layerGraph,layerFrame,subscribeIsolation} from 'remotion-studio-agent/layers';
import {eventFrame, timingPreview, timingTarget} from 'remotion-studio-agent/timing';
import {contentValue} from 'remotion-studio-agent/content';
import plan from '../remotion-agent-project.json' with {type:'json'};
import saved from '../remotion-agent-refine.json' with {type:'json'};

const {id,width,height,objects,timing} = plan.compositions[0];
const [highlight] = timing.events;
const colors = ['#244066','#47688a','#713e46','#fc876e','#ffc45e','#26486c','#78b9f2','#7fead8'];
const sizes = {Backdrop:[640,360],Platform:[510,26],Group:[162,100],Disc:[48,48],Tile:[52,46],Title:[470,50],Artwork:[110,84]};

function Scene() {
  const {isStudio,isRendering} = useRemotionEnvironment();
  const editing = isStudio && !isRendering;
  const frame = useCurrentFrame();
  const [draft,setDraft] = useState(null);
  useLayoutEffect(() => editing ? subscribeToPositionDraft(setDraft) : undefined,[editing]);
  const values = editing && draft ? draft : saved;
  const [solo,setSolo]=useState([]);
  useLayoutEffect(()=>editing?subscribeIsolation(setSolo):undefined,[editing]);
  const graph=React.useMemo(()=>layerGraph(plan.compositions[0],values),[values]);
 const {rows}=layerFrame(graph,values,frame,editing?solo:[]);
 const ranges=JSON.stringify(objects.filter(o=>o.from!==undefined||o.to!==undefined).map(o=>[o.id,o.from??null,o.to??null]));
  const items = rows.filter(row=>row.visible&&sizes[row.component]&&objects.some(o=>o.id===row.source)).map(object => {
    const tr = object.tr;
    const i=objects.findIndex(o=>o.id===object.source);
    const [w,h] = sizes[object.component].map(x=>x*tr.scale);
    const lit = object.source==='cards:a:tile' && object.time>=eventFrame(values,highlight);
    return {object,tr,style:{opacity:object.alpha,position:'absolute',left:tr.pivot[0]-w/2,top:tr.pivot[1]-h/2,width:w,height:h,
      borderRadius:object.component==='Disc'?'50%':object.component==='Backdrop'?0:10*tr.scale},color:contentValue(values, object, 'color') ?? (lit?'#fff2cc':colors[i])};
  });
  return <AbsoluteFill style={{background:'#111e30',overflow:'hidden'}}>
    {items.map(({object,tr,style,color}) => {
      if (object.component === 'Title') return <div key={object.id} data-demo-title style={{...style,color,
        textAlign:'center', fontSize:28*tr.scale, fontWeight:700, fontFamily:'system-ui', whiteSpace:'pre-wrap', overflow:'hidden'}}>
        {contentValue(values, object, 'text')}
      </div>;
      if (object.component === 'Artwork') return <Img key={object.id} data-demo-artwork
        src={staticFile(contentValue(values, object, 'asset'))} style={{...style, objectFit:'cover'}}/>;
      return <div key={object.id} style={{...style,
        background:object.component==='Backdrop'?`linear-gradient(160deg,${color},#142139 72%)`:color}}/>;
    })}
    {editing && <AbsoluteFill data-layer-frame={frame} data-layer-ranges={ranges} {...positionPreview({width,height,version:2})} {...timingPreview(timing)} style={{pointerEvents:'none'}}>
      {items.filter(item=>!item.object.disabled).map(({object,tr,style})=><button key={object.id} type="button" aria-label={object.name}
        {...transformTarget(object,tr)} {...(object.id==='cards:a:tile'?timingTarget(highlight.id):{})}
        data-studio-agent-target={JSON.stringify({id:object.id,name:object.name,component:object.component,source:'src/index.jsx'})}
        style={{...style,background:'transparent',border:0,padding:0,pointerEvents:'auto',cursor:'move',touchAction:'none'}}/>)}
    </AbsoluteFill>}
  </AbsoluteFill>;
}
registerRoot(()=><Composition id={id} component={Scene} width={width} height={height} fps={30} durationInFrames={timing.duration}/>);
