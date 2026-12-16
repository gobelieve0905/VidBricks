import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createRequire} from 'node:module';
import {PNG} from 'pngjs';
import {layerGraph,layerFrame} from './layers.mjs';
import {editCases} from './animation-check.mjs';
import {readRefinement} from './refine-store.mjs';
import {readProjectManifest} from './content-project.mjs';
import {sourceText} from './files.mjs';

// Only test layers expected to paint continuously. Transparent particle,
// timer and event-only layers can intentionally have gaps.
export function* frameCases(scene,values,layer){
  const graph=layerGraph(scene,values);
  const targets=new Set(),inherited=new Map();
  for(const n of graph.all){
    if(n.audio||n.invisible||n.disabled||n.cutIn>=n.cutOut)continue;
    if(layer?n.id!==layer:!(n.verifyVisible??(n.animation?.exit&&n.clock?.mode==='adaptive')))continue;
    targets.add(n.id);
    // A child already at its parent's edge cannot be extended directly.
    // Probe it separately when extending the enclosing group so a painted
    // sibling cannot mask an early exit.
    for(const parent of graph.ancestors(n)){
      if(parent.cutOut!==n.cutOut)break;
      if(!inherited.has(parent.id))inherited.set(parent.id,[]);
      inherited.get(parent.id).push(n.id);
    }
  }
  for(const test of editCases(scene,values,n=>targets.has(n.id)||inherited.has(n.id))){
    const ids=targets.has(test.original??test.id)?[test.id]:[];
    if(test.action==='延长')ids.push(...(inherited.get(test.id)??[]));
    if(!ids.length)continue;
    const next=layerGraph(scene,test.values);
    for(const id of ids){
      const before=graph.nodes.get(test.original??id),row=next.nodes.get(id);
      if(test.action==='延长'&&row.cutOut<=before.cutOut)continue;
      const first=row.cutIn+(row.clock?.enter??0);
      const last=Math.max(first,(row.clock?.exitStart??row.cutOut)-1);
      const frame=Math.min(row.cutOut-1,Math.floor((Math.max(first,test.action==='延长'?before.cutOut:first)+last)/2));
      if(frame<row.cutIn||!layerFrame(next,test.values,frame).nodes.get(row.id).visible)continue;
      yield {composition:scene.id,frame,layer:before.id,action:test.action,values:test.values,only:row.id};
    }
  }
}

export async function verifyFrames(root,{layer,required=[],browserExecutable=process.env.REMOTION_BROWSER_EXECUTABLE}={}){
  const spec=readProjectManifest(root),{values}=readRefinement(root);
  const cases=[];
  for(const scene of spec.compositions){
    if(scene.layerVersion!==1)continue;
    const first=cases.length;
    cases.push(...frameCases(scene,values,layer));
    if(cases.length>first&&(scene.layerEntry!=='src/Stage.jsx'||!sourceText(root,scene.layerEntry)?.includes('auditFrames')))
      throw Error('抽帧需要支持 auditFrames 的标准 Stage，请在迁移副本中接入或更新 Stage');
  }
  for(const prev of required){
    if(!cases.some(c=>c.composition===prev.composition&&c.layer===prev.layer&&c.action===prev.action))
      throw Error(`修正后缺少原验收项 ${prev.composition} / ${prev.layer} / ${prev.action}`);
  }
  if(!cases.length){
    if(layer)throw Error('找不到可单独抽帧的可见图层 '+layer);
    return {frames:0,failures:[]};
  }
  const project=createRequire(path.join(root,'package.json'));
  const {bundle}=project('@remotion/bundler');
  const {openBrowser,selectComposition,renderStill}=project('@remotion/renderer');
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),'layer-audit-'));
  let browser;
  try{
    // An isolated entry passes in-memory edits to the same Stage and art.
    // Normal renders always use the saved refinement.
    const entry=path.join(temp,'audit.jsx');
    const file=name=>JSON.stringify(path.join(root,'src',name));
    fs.writeFileSync(entry,`import {registerRoot} from 'remotion';
import {createVideo} from ${file('Stage.jsx')};
import * as art from ${file('art.jsx')};
registerRoot(createVideo(art.default,art.options,true));`);
    const serveUrl=await bundle({entryPoint:entry,rootDir:root,outDir:path.join(temp,'bundle'),
      publicDir:path.join(root,spec.publicDir??'public'),enableCaching:false,
      webpackOverride:config=>({...config,resolve:{...config.resolve,
        modules:[path.join(root,'node_modules'),...(config.resolve?.modules??['node_modules'])]}})});
    browser=await openBrowser('chrome',{browserExecutable});
    const opts={serveUrl,puppeteerInstance:browser,browserExecutable,logLevel:'error'};
    const selected=new Map(),failures=[];
    for(const {composition:id,frame,layer,action,values,only} of cases){
      const inputProps={values,only};
      if(!selected.has(id))selected.set(id,await selectComposition({...opts,id,inputProps:{}}));
      const composition=selected.get(id);
      const {buffer}=await renderStill({...opts,composition:{...composition,props:inputProps},inputProps,frame,imageFormat:'png',
        scale:Math.max(0.1,Math.min(1,640/Math.max(composition.width,composition.height)))});
      const {data}=PNG.sync.read(buffer);
      let opaque=false;
      for(let i=3;i<data.length;i+=4)if(data[i]>0){opaque=true;break}
      if(!opaque)failures.push({composition:id,layer,action,frame,message:'应可见的图层抽帧全透明，请核对退场时间与绘制条件'});
    }
    return {frames:cases.length,failures};
  }finally{
    try{await browser?.close({silent:true})}finally{fs.rmSync(temp,{recursive:true,force:true})}
  }
}
