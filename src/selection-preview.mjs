import {PNG} from 'pngjs';
import {reviewColumns} from '../runtime/src/creation-limits.mjs';
import {areaPreview} from '../runtime/creation-evidence.mjs';

// A source image, crop or solo layer must never replace the draft monitor.
// The transport still forwards the originals in full to the agent.
export function selectionPreview({details:d,content}={}){
  if(!d?.frames?.length||d.asset||d.layer||d.box?.x!==0||d.box?.y!==0||
      d.box.width!==d.width||d.box.height!==d.height)return;
  const images=content.filter(b=>b.type==='image'&&b.mimeType==='image/png');
  const frames=d.frames.map(f=>f.frame);
  if(images.length!==frames.length||frames.length>12)return;
  if(images.length===1&&images[0].data.length<4000000)return {image:images[0].data,frames};
  const scale=Math.min(1,280/Math.max(d.w,d.h));
  const w=Math.max(1,Math.floor(d.w*scale)),h=Math.max(1,Math.floor(d.h*scale));
  const cols=reviewColumns(frames.length);
  try{
    const sheet=new PNG({width:w*cols,height:h*Math.ceil(frames.length/cols)});
    for(const [i,block] of images.entries()){
      const png=PNG.sync.read(Buffer.from(block.data,'base64'));
      const pixels=areaPreview(png,Math.min(png.width,w),Math.min(png.height,h));
      if(pixels.length!==4*w*h)return;
      PNG.bitblt({width:w,height:h,data:pixels},sheet,0,0,w,h,i%cols*w,Math.floor(i/cols)*h);
    }
    return {image:PNG.sync.write(sheet).toString('base64'),frames};
  }catch{return;} // Display failure must never fail a model request.
}
