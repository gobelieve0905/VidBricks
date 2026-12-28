import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {analyzeVideoObjects,probeVideo,trackFrameSequence,validateObjectTracks} from '../src/local-video-analysis.mjs';

function synthetic(frame,x) {
  const width=20,height=12,data=Buffer.alloc(width*height*4);
  for(let y=0;y<height;y++)for(let col=0;col<width;col++){
    const at=(y*width+col)*4;data[at+3]=255;
    if(col>=x&&col<x+3&&y>=4&&y<7)data[at]=data[at+1]=data[at+2]=255;
  }
  return {frame,width,height,data};
}

test('本地帧差分跟踪为移动对象生成稳定 ID、层级和跨帧覆盖率',()=>{
  const tracks=trackFrameSequence([synthetic(0,0),synthetic(1,1),synthetic(2,2),synthetic(3,3)],{threshold:20,minPixels:2});
  assert.equal(tracks.length,1);
  assert.equal(tracks[0].id,'track-1');
  assert.equal(tracks[0].observations.length,3);
  const report=validateObjectTracks(tracks,{frameCount:4});
  assert.equal(report[0].status,'verified');
  assert.equal(report[0].maxGap,0);
});

test('降采样跟踪按采样步长计算覆盖率，不误判稳定轨迹',()=>{
  const track={id:'track-1',firstFrame:0,lastFrame:9,observations:[0,3,6,9].map(frame=>({frame,bbox:{x:frame,y:1,width:2,height:2}}))};
  const report=validateObjectTracks([track],{frameCount:12,sampleStep:3,maxGap:3});
  assert.equal(report[0].coverage,1);
  assert.equal(report[0].status,'verified');
});

test('真实视频可由本地 ffprobe/ffmpeg 产生对象候选和跟踪层级',()=>{
  const source=path.resolve('qa/render-speed/preset-veryfast.mp4');
  if(!fs.existsSync(source)||spawnSync('ffprobe',['-version']).status!==0||spawnSync('ffmpeg',['-version']).status!==0)return;
  const info=probeVideo(source);
  assert.ok(info.width>0&&info.height>0&&info.frameCount>0);
  const analysis=analyzeVideoObjects(source,{maxEdge:320,maxFrames:60,minTrackObservations:3});
  assert.equal(analysis.schemaVersion,1);
  assert.equal(analysis.provider,'local-frame-difference');
  assert.ok(analysis.frames.length>1);
  assert.ok(analysis.elements.length>0);
  for(const element of analysis.elements){
    assert.match(element.id,/^track-/);
    assert.equal(element.tracking.layer.role,'tracked-object');
    assert.ok(element.sourceFrameRange[1]>element.sourceFrameRange[0]);
  }
});
