import {prepare} from '../runtime/host.mjs';
import {withPage} from '../scripts/render/browser.mjs';
import {applyChanges,sourceText} from './files.mjs';
import {layerGraph} from './layers.mjs';
import {readRefinement} from './refine-store.mjs';

// A nonempty alpha channel does not mean the last line or even a complete
// glyph fits. Measure the browser's actual text after fonts have settled.
async function inspectPage({frame,ids}) {
  await window.seekFrame(frame);
  const elements=new Map(Array.from(document.querySelectorAll('#stage [data-layer] > [data-demo-title]'),
    node=>[node.parentElement.dataset.layer,node]));
  const fits=node=>node.scrollWidth<=node.clientWidth+1&&node.scrollHeight<=node.clientHeight+1;
  const issues=[],measured=[];
  for(const id of ids) {
    const node=elements.get(id);
    if(!node||!node.textContent)continue;
    measured.push(id);
    if(fits(node))continue;
    const issue={layer:id,frame,action:'文字排版',message:'文字超出 '+node.clientWidth+' × '+node.clientHeight+' 的文字框'};
    // For unstyled generated labels only, find a readable size using the
    // same line height as the typography inspector. Never mutate the preview.
    if(!node.hasAttribute('data-rich')){
      const probe=node.cloneNode(true);
      Object.assign(probe.style,{position:'absolute',inset:'0',visibility:'hidden',lineHeight:'1.25',overflowWrap:'anywhere'});
      node.parentElement.append(probe);
      try {
        const max=Math.min(28,Math.floor((node.clientHeight-1)/1.25));
        for(let size=max;size>=12;size--){
          probe.style.fontSize=size+'px';
          if(fits(probe)){issue.fontSize=size;break;}
        }
      } finally {probe.remove();}
    }
    issues.push(issue);
  }
  return {issues,measured};
}

export async function checkTitles(directory,{layer,generated=false}={}) {
  const name='remotion-agent-project.json',before=sourceText(directory,name);
  const plan=JSON.parse(before),{values,revision}=readRefinement(directory);
  const checked=new Set(),failures=[],fitted=[];
  for(const scene of plan.compositions) {
    if(scene.layerVersion!==1)continue;
    const groups=new Map(),graph=layerGraph(scene,values);
    for(const row of graph.all){
      if(layer&&row.id!==layer||row.removed||row.invisible||row.cutIn>=row.cutOut)continue;
      if(!row.typography&&(row.component!=='Title'||plan.components?.some(c=>c.name==='Title')))continue;
      const frame=Math.floor((row.cutIn+row.cutOut-1)/2);
      if(!groups.has(frame))groups.set(frame,[]);
      groups.get(frame).push(row.id);
    }
    if(!groups.size)continue;
    const snapshot=await prepare({directory,id:scene.id,mode:'check'});
    await withPage(snapshot,async({page})=>{
      for(const [frame,ids] of groups) {
        const {issues,measured}=await page.evaluate(inspectPage,{frame,ids});
        for(const id of measured)checked.add(id);
        for(const issue of issues) {
          const row=scene.objects.find(n=>n.id===issue.layer);
          const node=graph.nodes.get(issue.layer);
          const protectedStyle=node.disabled||node.protect?.includes('style');
          if(protectedStyle)issue.protected=true;
          if(generated&&issue.fontSize&&row?.component==='Title'&&row.content?.text&&!row.typography&&
            !protectedStyle&&!values.content?.[row.id]&&!scene.regions?.length) {
            row.typography={basis:row.content.text,style:{fontSize:issue.fontSize,lineHeight:1.25},runs:[]};
            fitted.push({...issue,composition:scene.id});
          }else failures.push({...issue,composition:scene.id});
        }
      }
    });
  }
  if(fitted.length){
    if(readRefinement(directory).revision!==revision)throw Error('文字检查期间工程已被修改，请重新检查');
    applyChanges(directory,[{name,before,after:JSON.stringify(plan,null,2)+'\n'}]);
    const repeated=await checkTitles(directory,{layer});
    return {...repeated,fitted};
  }
  return {checked:[...checked],failures,fitted};
}
