import {creationIssue} from './creation-context.mjs';
import {reviewChoices} from './creation-intent.mjs';
import {readDrawings,attachDrawings} from './generated-art.mjs';
import {checkDrawings} from '../src/check-drawings.mjs';
import path from 'node:path';
import {hash,saveJson} from '../src/files.mjs';
import {PNG} from 'pngjs';
import {checkPositionProject} from '../src/position-check.mjs';
import {withPage} from '../scripts/render/browser.mjs';
import {seekAndCapture} from '../scripts/render/surface.mjs';
import {mergeTracks} from './src/linked-tracks.mjs';
import {prepare} from './host.mjs';
import {inCopy,readLocal} from './trial.mjs';
import {compileScene} from './agent-scene.mjs';
import {verifySubjects,checkDrawingBindings,mediaAudit,traceDrawingMedia} from './agent-bindings.mjs';

function samples(scene){
  const last=scene.timing.duration-1;
  const frames=new Set([0,.2,.5,.8,1].map(t=>Math.round(last*t)));
  const moving=scene.objects.find(o=>o.keys?.length>1||o.effects?.length||o.animation);
  if(moving){
    const {from,to,keys}=moving;
    frames.add(keys?.[0].f??from);
    frames.add(keys?.[Math.floor(keys.length/2)].f??Math.min(to-1,from+5));
    frames.add(keys?.at(-1).f??to-1);
  }
  for(const event of scene.timing.events){
    const key=event.base;
    for(const f of [key,key-1,key+1])if(f>=0&&f<=last&&frames.size<12)frames.add(f);
  }
  return [...frames].sort((a,b)=>a-b);
}
async function inspect(snapshot,scene,signal,custom){
  const frames=samples(scene),{width,height}=scene;
  const audit=custom.length?mediaAudit(scene,custom,snapshot.job.manifest.components):null;
  // Also inspect short-lived objects between the normal contact sheet frames.
  const extra=new Set();
  for(const n of custom){
    if(extra.size>=8)break;
    if(!frames.some(f=>f>=n.from&&f<n.to))extra.add(Math.floor((n.from+n.to-1)/2));
  }
  const scale=Math.min(1,280/Math.max(width,height));
  const w=Math.max(1,Math.floor(width*scale)),h=Math.max(1,Math.floor(height*scale));
  const columns=Math.min(frames.length,4);
  const sheet=new PNG({width:w*columns,height:h*Math.ceil(frames.length/columns)});
  let varied=false,changed=false;
  await withPage(snapshot,async({page})=>{
    if(audit)await page.evaluate(traceDrawingMedia);
    for(const [i,f] of frames.entries()){
      signal?.throwIfAborted();
      await page.evaluate(seekAndCapture,{f,width,height});
      await audit?.inspect(page,f);
      const png=PNG.sync.read(await page.screenshot({type:'png',optimizeForSpeed:true}));
      if(png.width!==width||png.height!==height)throw Error('实际渲染尺寸偏离目标规格');
      for(let y=0;y<h;y++)for(let x=0;x<w;x++){
        const src=4*(Math.floor(y/scale)*width+Math.floor(x/scale));
        const dest=4*((Math.floor(i/columns)*h+y)*sheet.width+i%columns*w+x);
        for(let c=0;c<3;c++){
          const v=sheet.data[dest+c]=png.data[src+c];
          if(Math.abs(v-png.data[c])>8)varied=true;
          if(i&&Math.abs(sheet.data[4*(y*sheet.width+x)+c]-v)>4)changed=true;
        }
        sheet.data[dest+3]=255;
      }
    }
    for(const f of extra){
      signal?.throwIfAborted();
      await page.evaluate(seekAndCapture,{f,width,height});
      await audit.inspect(page,f);
    }
  });
  const drawingDetails=audit?.finish();
  if(!varied)throw Error('抽检画面均为纯色，请检查主体的大小、时间和遮挡');
  return {frames,changed,drawingDetails,image:PNG.sync.write(sheet).toString('base64')};
}

// The Pi extension and the host run the same checks. Always verify the final bytes again.
export async function review(folder,config,program,signal){
  const doc={manifest:readLocal(path.join(folder,'vidbricks-project.json')),values:readLocal(path.join(folder,'vidbricks-refine.json'))};
  const {scene,subjects,needsMotion,animated,assets}=compileScene(program,config,doc.manifest.resources?.portable);
  if(config.intent)reviewChoices(program,scene,config.intent,{portable:[],explicit:new Set()},assets);
  // The restricted agent can overwrite files, but cannot delete a previous
  // attempt's drawing tree. An explicit empty declaration retires that tree.
  const files=Array.isArray(program.components)&&!program.components.length?{}:readDrawings(folder);
  const {next,sources}=attachDrawings(folder,mergeTracks(doc,config.id,scene),program,files,config.id);
  const preview=next.manifest.compositions.find(s=>s.id===config.id);
  const custom=checkDrawingBindings(preview,next.manifest.components??[],files,config.files);
  return inCopy(folder,next,async root=>{
    signal?.throwIfAborted();
    if(program.checks!=null){
      if(!Array.isArray(program.checks)||program.checks.length>100)throw Error('checks 最多 100 项');
      if(program.checks.length)saveJson(path.join(root,'vidbricks-checks.json'),
        program.checks.map(test=>({...test,composition:config.id})));
    }
    const {simulated,verified,warnings}=checkPositionProject(root,{requireLayers:true,edits:true});
    if(sources)await checkDrawings(root);
    const snapshot=await prepare({directory:root,id:config.id});
    const {frames,changed,drawingDetails,image}=await inspect(snapshot,preview,signal,custom);
    if(needsMotion&&!changed)throw Error('抽检帧没有画面变化，请检查运动曲线与图层遮挡');
    if(subjects.length)await withPage({...snapshot,job:{...snapshot.job,mode:'check'}},({page})=>verifySubjects(page,preview,subjects,signal));
    return {scene,image,files,report:{subjects:subjects.length,sources:Object.keys(files),layers:scene.objects.length,customLayers:custom.length,drawingDetails,animated,assets,frames,changed,simulated,verified,warnings}};
  },[],sources);
}
export const reviewId=(config,program,files)=>hash(JSON.stringify([config,program,files]));
export async function checkWorkspace(folder,signal){
  const config=readLocal(path.join(folder,'.studio.json'));
  const program=readLocal(path.join(folder,'scene.json'));
  if(!program)throw Error('请先写入 scene.json');
  if(config.referenceAnalysis&&program.references===undefined)program.references=config.referenceAnalysis;
  const {image,report,files}=await review(folder,config,program,signal).catch(error=>{
    signal?.throwIfAborted();
    throw Error(JSON.stringify(creationIssue(error,config,program,folder)),{cause:error});
  });
  saveJson(path.join(folder,'.inspected.json'),reviewId(config,program,files));
  return {content:[{type:'text',text:JSON.stringify(report)},{type:'image',mimeType:'image/png',data:image}],details:report};
}
