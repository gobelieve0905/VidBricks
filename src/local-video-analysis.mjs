import {execFileSync} from 'node:child_process';

const DEFAULT_MAX_FRAMES=240;
const DEFAULT_MAX_EDGE=360;
const DEFAULT_THRESHOLD=28;

function finite(value,fallback) {return Number.isFinite(value)?value:fallback;}

function parseRate(value) {
  const [num,den]=String(value??'').split('/').map(Number);
  return Number.isFinite(num)&&Number.isFinite(den)&&den>0?num/den:0;
}

export function probeVideo(source,{ffprobe='ffprobe'}={}) {
  const output=execFileSync(ffprobe,['-v','error','-show_streams','-show_format','-of','json',source],{encoding:'utf8'});
  const data=JSON.parse(output);
  const stream=data.streams?.find(row=>row.codec_type==='video');
  if(!stream||!Number.isSafeInteger(Number(stream.width))||!Number.isSafeInteger(Number(stream.height)))
    throw Error('源素材缺少可分析的视频流');
  const fps=parseRate(stream.avg_frame_rate&&stream.avg_frame_rate!=='0/0'?stream.avg_frame_rate:stream.r_frame_rate);
  const duration=Number(stream.duration??data.format?.duration);
  if(!(fps>0&&duration>0))throw Error('无法读取源素材帧率或时长');
  return {width:Number(stream.width),height:Number(stream.height),fps,duration,
    frameCount:Math.max(1,Math.round(duration*fps))};
}

function analysisSize(width,height,maxEdge) {
  const edge=Math.max(32,Math.min(2048,Math.floor(maxEdge)));
  const scale=Math.min(1,edge/Math.max(width,height));
  return {width:Math.max(1,Math.round(width*scale)),height:Math.max(1,Math.round(height*scale))};
}

export function decodeVideoFrames(source,{ffmpeg='ffmpeg',ffprobe='ffprobe',maxEdge=DEFAULT_MAX_EDGE,maxFrames=DEFAULT_MAX_FRAMES}={}) {
  if(!Number.isSafeInteger(maxFrames)||maxFrames<1||maxFrames>2000)throw Error('视频分析帧数上限无效');
  const info=probeVideo(source,{ffprobe});
  const step=Math.max(1,Math.ceil(info.frameCount/maxFrames));
  const size=analysisSize(info.width,info.height,maxEdge);
  const filter=step===1?`scale=${size.width}:${size.height}:flags=bilinear`:
    `select=not(mod(n\\,${step})),scale=${size.width}:${size.height}:flags=bilinear`;
  const raw=execFileSync(ffmpeg,['-nostdin','-v','error','-i',source,'-vf',filter,'-pix_fmt','rgba','-f','rawvideo','pipe:1'],{
    maxBuffer:Math.max(32*1024*1024,size.width*size.height*4*Math.min(info.frameCount,maxFrames)+16*1024*1024),
    timeout:Math.max(30000,Math.min(300000,Math.ceil(info.duration*5000)+30000))
  });
  const bytes=size.width*size.height*4;
  const frames=[];
  for(let offset=0,index=0;offset+bytes<=raw.length;offset+=bytes,index++)
    frames.push({frame:Math.min(info.frameCount-1,index*step),width:size.width,height:size.height,data:raw.subarray(offset,offset+bytes)});
  if(!frames.length)throw Error('视频没有可分析的帧');
  return {source,info,size,step,frames};
}

function boxForPixels(pixels,width,height) {
  let left=width,top=height,right=-1,bottom=-1;
  for(const [x,y] of pixels){if(x<left)left=x;if(x>right)right=x;if(y<top)top=y;if(y>bottom)bottom=y;}
  return right<left?null:{x:left,y:top,width:right-left+1,height:bottom-top+1};
}

function overlap(a,b) {
  const left=Math.max(a.x,b.x),top=Math.max(a.y,b.y),right=Math.min(a.x+a.width,b.x+b.width),bottom=Math.min(a.y+a.height,b.y+b.height);
  const area=Math.max(0,right-left)*Math.max(0,bottom-top);
  return area/(a.width*a.height+b.width*b.height-area||1);
}

function centerDistance(a,b) {
  const ax=a.x+a.width/2,ay=a.y+a.height/2,bx=b.x+b.width/2,by=b.y+b.height/2;
  return Math.hypot(ax-bx,ay-by);
}

function pixelDifference(a,b,index,threshold) {
  return Math.abs(a[index]-b[index])+Math.abs(a[index+1]-b[index+1])+Math.abs(a[index+2]-b[index+2])>=threshold;
}

function components(mask,width,height,minPixels) {
  const seen=new Uint8Array(width*height),out=[];
  const at=(x,y)=>y*width+x;
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    const start=at(x,y);if(seen[start]||!mask[start])continue;
    const queue=[[x,y]],pixels=[];seen[start]=1;
    for(let i=0;i<queue.length;i++){
      const [cx,cy]=queue[i];pixels.push([cx,cy]);
      for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++){
        if(!dx&&!dy)continue;
        const nx=cx+dx,ny=cy+dy;if(nx<0||ny<0||nx>=width||ny>=height)continue;
        const next=at(nx,ny);if(!seen[next]&&mask[next]){seen[next]=1;queue.push([nx,ny]);}
      }
    }
    if(pixels.length>=minPixels)out.push({bbox:boxForPixels(pixels,width,height),pixels: pixels.length});
  }
  return out.filter(row=>row.bbox);
}

function mergeComponents(rows,gap=2) {
  const merged=[];
  for(const row of rows){
    let current={...row,bbox:{...row.bbox}};
    let joined=true;
    while(joined){
      joined=false;
      for(let i=0;i<merged.length;i++){
        const other=merged[i].bbox,a=current.bbox;
        const separatedX=Math.max(other.x-(a.x+a.width),a.x-(other.x+other.width),0);
        const separatedY=Math.max(other.y-(a.y+a.height),a.y-(other.y+other.height),0);
        const overlapY=Math.min(other.y+other.height,a.y+a.height)-Math.max(other.y,a.y);
        const overlapX=Math.min(other.x+other.width,a.x+a.width)-Math.max(other.x,a.x);
        if((separatedX<=gap&&overlapY>0)||(separatedY<=gap&&overlapX>0)){
          current={pixels:current.pixels+merged[i].pixels,bbox:{x:Math.min(a.x,other.x),y:Math.min(a.y,other.y),
            width:Math.max(a.x+a.width,other.x+other.width)-Math.min(a.x,other.x),height:Math.max(a.y+a.height,other.y+other.height)-Math.min(a.y,other.y)}};
          merged.splice(i,1);joined=true;break;
        }
      }
    }
    merged.push(current);
  }
  return merged;
}

export function detectFrameComponents(frame,background,{threshold=DEFAULT_THRESHOLD,minPixels}={}) {
  if(!frame||!background||frame.width!==background.width||frame.height!==background.height)throw Error('视频帧尺寸不一致');
  const width=frame.width,height=frame.height,limit=Math.max(2,minPixels??Math.ceil(width*height*0.0002));
  const mask=new Uint8Array(width*height);
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    const at=y*width+x;mask[at]=pixelDifference(frame.data,background.data,at*4,threshold)?1:0;
  }
  return mergeComponents(components(mask,width,height,limit));
}

function addObservation(track,component,frame) {
  track.observations.push({frame,bbox:component.bbox,pixels:component.pixels,visible:true});
  track.last=component.bbox;
}

export function trackFrameSequence(frames,{threshold=DEFAULT_THRESHOLD,minPixels,matchIoU=.08,maxGap=2,minTrackObservations=3}={}) {
  if(!Array.isArray(frames)||frames.length<2)throw Error('跟踪至少需要两帧');
  const tracks=[],background=frames[0];
  for(const current of frames.slice(1)){
    const detections=detectFrameComponents(current,background,{threshold,minPixels});
    const used=new Set();
    for(const detection of detections){
      let best,bestScore=0;
      for(const track of tracks){
        if(track.lastFrame<current.frame-maxGap||track.lastFrame>=current.frame)continue;
        const score=overlap(track.last,detection.bbox)+Math.max(0,1-centerDistance(track.last,detection.bbox)/Math.max(track.last.width,track.last.height,4))*.2;
        if(score>bestScore&&score>=matchIoU&&!used.has(track.id)){best=track;bestScore=score;}
      }
      if(!best){best={id:'track-'+(tracks.length+1),observations:[],last:detection.bbox,lastFrame:current.frame,firstFrame:current.frame};tracks.push(best);}
      addObservation(best,detection,current.frame);best.lastFrame=current.frame;used.add(best.id);
    }
  }
  return tracks.filter(track=>track.observations.length>=minTrackObservations).map(track=>({id:track.id,firstFrame:track.firstFrame,lastFrame:track.lastFrame,observations:track.observations}));
}

function layersForTracks(tracks) {
  const ordered=[...tracks].sort((a,b)=>{
    const ay=a.observations.reduce((sum,row)=>sum+row.bbox.y+row.bbox.height,0)/a.observations.length;
    const by=b.observations.reduce((sum,row)=>sum+row.bbox.y+row.bbox.height,0)/b.observations.length;
    return ay-by||a.id.localeCompare(b.id);
  });
  return ordered.map((track,zIndex)=>({...track,layer:{zIndex,parentId:null,role:'tracked-object'}}));
}

function scaleTrack(track,sourceWidth,sourceHeight,analysisWidth,analysisHeight) {
  const sx=sourceWidth/analysisWidth,sy=sourceHeight/analysisHeight;
  const scaleBox=box=>{
    const x=Math.max(0,Math.min(sourceWidth-1,Math.round(box.x*sx)));
    const y=Math.max(0,Math.min(sourceHeight-1,Math.round(box.y*sy)));
    return {x,y,width:Math.max(1,Math.min(sourceWidth-x,Math.round(box.width*sx))),
      height:Math.max(1,Math.min(sourceHeight-y,Math.round(box.height*sy)))};
  };
  return {...track,observations:track.observations.map(row=>({...row,bbox:scaleBox(row.bbox)}))};
}

export function validateObjectTracks(tracks,{frameCount,minCoverage=.5,maxGap=3,sampleStep=1}={}) {
  if(!Array.isArray(tracks))throw Error('跟踪结果无效');
  const stride=Number.isSafeInteger(sampleStep)&&sampleStep>0?sampleStep:1;
  return tracks.map(track=>{
    const from=track.firstFrame??track.observations?.[0]?.frame??0,to=track.lastFrame??from;
    const expected=Math.max(1,Math.ceil((to-from+1)/stride)),observed=new Set((track.observations??[]).map(row=>row.frame));
    let gap=0,current=0;for(let frame=from;frame<=to;frame++)if(observed.has(frame))current=0;else{current++;gap=Math.max(gap,current);}
    const coverage=(track.observations?.length??0)/expected;
    return {id:track.id,from,to,coverage,maxGap:gap,status:coverage>=minCoverage&&gap<=maxGap?'verified':'partial',frameCount};
  });
}

export function analyzeVideoObjects(source,options={}) {
  const decoded=decodeVideoFrames(source,options);
  // 帧采样后相邻观测的源帧号可能相隔多个帧。跟踪容差跟随采样步长，
  // 避免长视频因降采样把同一对象误拆成多个 ID。
  const trackingOptions={...options,maxGap:options.maxGap??Math.max(2,decoded.step)};
  const tracks=layersForTracks(trackFrameSequence(decoded.frames,trackingOptions))
    .map(track=>scaleTrack(track,decoded.info.width,decoded.info.height,decoded.size.width,decoded.size.height));
  const validation=validateObjectTracks(tracks,{frameCount:decoded.info.frameCount,maxGap:options.maxGap??Math.max(3,decoded.step),sampleStep:decoded.step});
  return {schemaVersion:1,provider:'local-frame-difference',sourceDigest:options.sourceDigest??null,
    frames:decoded.frames.map(row=>row.frame),status:'observed',tracking:{method:'frame-difference-iou',step:decoded.step,size:decoded.size,validation},
    elements:tracks.map((track,index)=>({id:track.id,name:'跟踪对象 '+(index+1),kind:'unknown',component:null,parentId:null,
      bbox:track.observations[0].bbox,sourceFrameRange:[track.firstFrame,track.lastFrame+1],confidence:validation[index].coverage,
      recognitionStatus:'observed',representation:'structural-only',editability:'unverified',tracking:{...track,method:'frame-difference-iou'}}))};
}
