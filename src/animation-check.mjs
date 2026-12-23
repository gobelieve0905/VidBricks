import {legacyEngine} from './legacy-identity.mjs';
import {parse} from '@babel/parser';
import path from 'node:path';
import {sourceText} from './files.mjs';
import {duplicateLayers,editLayers,layerFrame,layerGraph,sourceToFrame} from './layers.mjs';

// Inspect executable syntax, never evaluate project code in video_check.
export function scanAnimation(root,entry){
  const seen=new Set(),warnings=[];
  function scan(file){
    if(seen.has(file)||seen.size>=100)return;
    seen.add(file);
    let ast;
    try{
      const code=sourceText(root,file);
      if(!code)return;
      ast=parse(code,{sourceType:'unambiguous',plugins:['jsx','typescript','importAttributes']});
    }catch(e){
      warnings.push({file,message:'无法静态检查动画 · '+e.message});
      return;
    }
    const aliases=new Set(['frame','time','localFrame','currentFrame']);
    const hooks=new Set(['useCurrentFrame']),interpolators=new Set(['interpolate']);
    const name=n=>n?.name??n?.property?.name;
    const numeric=n=>n?.type==='NumericLiteral';
    const clock=n=>aliases.has(name(n))||hooks.has(name(n?.callee));
    const fixed=n=>numeric(n)||['to','from','visualTo'].includes(n?.property?.name);
    function warn(n,message){warnings.push({file,line:n.loc.start.line,message})}
    function visit(n){
      if(!n||typeof n!=='object'||!n.type)return;
      if(n.type==='ImportDeclaration'||n.type==='ExportNamedDeclaration'||n.type==='ExportAllDeclaration'){
        const ref=n.source?.value;
        if(ref===legacyEngine)for(const s of n.specifiers??[]){
          if(s.imported?.name==='useCurrentFrame')hooks.add(s.local.name);
          if(s.imported?.name==='interpolate')interpolators.add(s.local.name);
        }
        if(ref?.startsWith('.')){
          const base=path.posix.join(path.posix.dirname(file),ref);
          if(!base.startsWith('../')){
            for(const ext of path.posix.extname(base)?['']:['.jsx','.tsx','.js','.ts','.mjs','/index.jsx','/index.tsx']){
              const next=base+ext;
              if(!/\.[cm]?[jt]sx?$/.test(next))continue;
              try{if(!sourceText(root,next))continue}catch{continue}
              scan(next);break;
            }
          }
        }
      }
      if(n.type==='VariableDeclarator'&&n.id.name&&clock(n.init))aliases.add(n.id.name);
      if(n.type==='CallExpression'){
        if(hooks.has(name(n.callee)))warn(n,'全局帧可能绕过图层移时，请使用 time 或 motion');
        if(interpolators.has(name(n.callee))&&clock(n.arguments[0])&&n.arguments[1]?.elements?.some(fixed))
          warn(n,'固定插值区间可能提前退场，请核对 animation.exit 或 motion.exitProgress');
      }
      if(n.type==='BinaryExpression'&&['<','>','<=','>=','===','=='].includes(n.operator)&&
          ((clock(n.left)&&fixed(n.right))||(clock(n.right)&&fixed(n.left))))
        warn(n,'固定帧判断可能绕过裁剪，请核对 motion.remaining 与图层有效区间');
      for(const v of Object.values(n))if(Array.isArray(v))v.forEach(visit);else if(v?.type)visit(v);
    }
    visit(ast.program);
  }
  scan(entry);
  return warnings;
}

export function* editCases(scene,values,include=()=>true){
  const graph=layerGraph(scene,values);
  for(const n of graph.all){
    if(n.disabled||n.removed||n.audio||n.invisible||n.cutIn>=n.cutOut||!include(n))continue;
    const end=graph.nodes.get(n.parentId)?.cutOut??graph.duration;
    const length=n.cutOut-n.cutIn;
    const edit=patch=>editLayers(scene,values,{[n.id]:patch});
    if(end>n.cutOut){
      yield {id:n.id,action:'延长',values:edit({out:Math.min(end,n.cutOut+length)-n.offset})};
      yield {id:n.id,action:'移时',values:edit({shift:(n.shift??0)+Math.min(30,end-n.cutOut)})};
    }
    if(length>1)yield {id:n.id,action:'缩短',values:edit({out:n.cutIn+Math.ceil(length/2)-n.offset})};
    const copy=duplicateLayers(scene,values,[n.id],{full:true});
    yield {id:copy.ids[0],original:n.id,action:'完整复制',values:copy.values};
  }
}

// In-memory simulations are independent of source edits and of one another.
export function checkEdits(scene,values){
  const original=layerGraph(scene,values);
  let count=0;
  for(const test of editCases(scene,values)){
    const graph=layerGraph(scene,test.values),row=graph.nodes.get(test.id);
    const before=original.nodes.get(test.original??test.id);
    const fail=message=>{throw Error(`${scene.id} / ${before.id} · ${test.action} · ${message}`)};
    if(test.action==='延长'&&row.cutOut<=before.cutOut)fail('出点未延长');
    if(test.action==='缩短'&&row.cutOut>=before.cutOut)fail('出点未缩短');
    const delta=row.offset-before.offset;
    if(test.action==='移时'&&delta<=0)fail('移时未生效');
    if(test.original&&row.source!==before.source&&!row.group)fail('复制丢失来源');
    const f=Math.floor((row.cutIn+row.cutOut-1)/2);
    const sample=layerFrame(graph,test.values,f).nodes.get(row.id);
    if(!Number.isFinite(sample.tr.scale)||!Number.isFinite(sample.tr.scaleX??sample.tr.scale)||!Number.isFinite(sample.tr.scaleY??sample.tr.scale)||!Number.isFinite(sample.alpha))fail(`第 ${f} 帧变换无效`);
    for(const child of graph.all){
      if(child.removed)continue;
      if(child.parentId===row.id&&child.cutIn<child.cutOut&&(child.cutIn<row.cutIn||child.cutOut>row.cutOut))fail('子层超出父组');
      if(!child.audio||child.anchorId!==row.id)continue;
      if(child.cutIn<child.cutOut&&(child.cutIn<row.cutIn||child.cutOut>row.cutOut))fail('音效超出主层');
      if(child.sync==='exit'&&row.clock?.exit&&child.start!==row.clock.exitStart+(child.shift??0)&&
         child.parentId===row.parentId&&child.in==null)fail('退场音效失步');
      if(test.action==='移时'&&child.start-original.nodes.get(child.id).start!==delta&&
         row.cutOut-before.cutOut===delta&&row.cutIn-before.cutIn===delta)fail('音效移时不一致');
    }
    if(row.clock?.mode==='stretch'&&sourceToFrame(row,row.clock.end)!==row.cutOut)fail('变速终点无效');
    count++;
  }
  return count;
}
