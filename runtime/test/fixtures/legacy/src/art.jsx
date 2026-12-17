import React from 'react';
import {AbsoluteFill, Img, staticFile} from 'remotion';
import {eventFrame} from 'remotion-studio-agent/timing';

function Shape({row, time, scene, values, props}) {
  const lit = row.eventId && time >= eventFrame(values, scene.timing.events[0]);
  return <AbsoluteFill style={{borderRadius:row.component === 'Disc' ? '50%' : 10,
    background:lit ? '#fff2cc' : props.tint}}/>;
}

export const options = {background:'#111e30'};
export default {
  Backdrop: () => <AbsoluteFill style={{background:'linear-gradient(160deg,#244066,#142139 72%)'}}/>,
  Platform: Shape, Group: Shape, Disc: Shape, Tile: Shape,
  Title: ({text,color}) => <div data-demo-title style={{color,textAlign:'center',fontSize:28,
    fontWeight:700,fontFamily:'system-ui',whiteSpace:'pre-wrap',overflow:'hidden',height:'100%'}}>{text}</div>,
  Artwork: ({asset}) => <Img data-demo-artwork src={staticFile(asset)}
    style={{width:'100%',height:'100%',objectFit:'cover',borderRadius:10}}/>,
};
