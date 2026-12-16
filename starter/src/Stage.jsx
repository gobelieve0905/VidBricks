import React, {useLayoutEffect, useMemo, useState} from 'react';
import {AbsoluteFill, Composition, Html5Audio, Sequence, staticFile, useCurrentFrame, useRemotionEnvironment} from 'remotion';
import {positionPreview, subscribeToPositionDraft} from 'remotion-studio-agent/position';
import {transformTarget} from 'remotion-studio-agent/transform';
import {layerGraph, layerFrame, subscribeIsolation} from 'remotion-studio-agent/layers';
import {timingPreview, timingTarget} from 'remotion-studio-agent/timing';
import {contentValue} from 'remotion-studio-agent/content';
import plan from '../remotion-agent-project.json' with {type:'json'};
import saved from '../remotion-agent-refine.json' with {type:'json'};

// Keep the source playhead when a parent, the owner or the clip trims the attack.
function AgentSfx({row, asset}) {
  const start = Math.max(row.cutIn, row.from + row.offset);
  if (start >= row.cutOut) return null;
  return <Sequence layout="none" from={start} durationInFrames={row.cutOut - start}>
    <Html5Audio src={staticFile(asset)} trimBefore={start - row.offset - row.from} volume={row.alpha}/>
  </Sequence>;
}

// Keep the edit surface and export on the same frame, geometry and paint order.
function Stage({scene, parts, pivot, background, audit}) {
  const {width, height, objects, timing} = scene;
  const {isStudio, isRendering} = useRemotionEnvironment();
  const editing = isStudio && !isRendering;
  const frame = useCurrentFrame();
  const [draft, setDraft] = useState(null);
  const [solo, setSolo] = useState([]);
  useLayoutEffect(() => editing ? subscribeToPositionDraft(setDraft) : undefined, [editing]);
  useLayoutEffect(() => editing ? subscribeIsolation(setSolo) : undefined, [editing]);
  const values = audit?.values ?? (editing && draft ? draft : saved);
  const graph = useMemo(() => layerGraph(scene, values), [scene, values]);
  const ranges = useMemo(() => JSON.stringify(objects.filter(o => o.from !== undefined || o.to !== undefined)
    .map(o => [o.id, o.from ?? null, o.to ?? null])), [objects]);
  const {rows, nodes} = layerFrame(graph, values, frame, audit?.only ? [audit.only] : editing ? solo : [], pivot);
  const art = [], targets = [];
  for (const row of rows) {
    if (!row.visible) continue;
    const Part = Object.hasOwn(parts, row.component) ? parts[row.component] :
      row.component === 'AgentSfx' ? AgentSfx : undefined;
    // Groups created in Studio have no artwork of their own.
    if (row.group && (!Part || !row.size)) continue;
    if (!Part) throw Error(`缺少绘制组件 ${row.component}（${row.id}）`);
    const [w, h] = row.size ?? [width, height];
    const [x, y] = row.tr.pivot;
    const style = {position:'absolute', left:x-w/2, top:y-h/2, width:w, height:h,
      transform:`scale(${row.tr.scale})`, opacity:row.alpha};
    const element = <Part row={row} time={row.time} motion={row.motion} props={row.props} width={w} height={h}
      text={contentValue(values,row,'text')} color={contentValue(values,row,'color')}
      asset={contentValue(values,row,'asset')} values={values} scene={scene} nodes={nodes}/>;
    if (row.audio) {
      art.push(<React.Fragment key={row.id}>{element}</React.Fragment>);
      continue;
    }
    art.push(<div key={row.id} style={style}>{element}</div>);
    if (editing && !row.disabled) targets.push(
      <button key={row.id} type="button" aria-label={row.name} {...transformTarget(row,row.tr)}
        {...(row.eventId ? timingTarget(row.eventId) : {})}
        data-studio-agent-target={JSON.stringify({id:row.id,name:row.name,component:row.component,source:'src/art.jsx'})}
        style={{...style,background:'transparent',border:0,padding:0,pointerEvents:'auto',cursor:'move',touchAction:'none'}}/>
    );
  }
  return <AbsoluteFill style={{background:audit?'transparent':background,overflow:'hidden'}}>
    {art}
    {editing && <AbsoluteFill data-layer-frame={frame} data-layer-ranges={ranges}
      {...positionPreview({width,height,version:2})} {...(timing ? timingPreview(timing) : {})}
      style={{pointerEvents:'none'}}>{targets}</AbsoluteFill>}
  </AbsoluteFill>;
}

export function createVideo(parts, {pivot, background} = {}, auditFrames = false) {
  const compositions = plan.compositions.map(scene => {
    const Video = props => <Stage audit={auditFrames ? props : undefined} scene={scene} parts={parts} pivot={pivot} background={background}/>;
    return <Composition key={scene.id} id={scene.id} component={Video} width={scene.width} height={scene.height}
      fps={scene.fps ?? 30} durationInFrames={scene.duration ?? scene.timing.duration}/>;
  });
  return () => <>{compositions}</>;
}
