import {build} from 'esbuild';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {projectArt} from '../project-art.mjs';
import {attachDrawings,rememberArt,stagedArt} from '../generated-art.mjs';
import {sourceText} from '../../src/files.mjs';

const bridge={name:'entry',setup(b){
  b.onLoad({filter:/portable-entry\.js$/,namespace:'file'},()=>({contents:"export {default} from './project-art.mjs';",resolveDir:import.meta.dirname}));
  b.onResolve({filter:/^portable-entry$/},()=>({path:path.join(import.meta.dirname,'portable-entry.js')}));
}};

// Extract only declarations belonging to the selected drawing. A multi-export
// entry must be a static object, otherwise slicing it risks sharing other scenes.
export async function captureDrawing(directory,manifest,part){
  const names=new Set(part.layers.map(t=>t.layer.component));
  const components=manifest.components?.filter(c=>names.has(c.name))??[];
  if(!components.length)return;
  if(components.some(c=>c.legacy||c.version!==1||!/^[a-zA-Z][a-zA-Z0-9_]*$/.test(c.name)))throw Error('请先将旧版绘制组件独立化');
  const pending=new Map(stagedArt(directory,manifest));
  let entry=manifest.art;
  if(/^src\/ai-[a-f0-9]{32}\/index\.tsx$/.test(entry)){
    const wrapper=pending.get(entry)??sourceText(directory,entry);
    if(!components.every(c=>wrapper.includes(':parts.'+c.name)))throw Error('请分别导出不同绘制版本的组件');
    entry=entry.replace(/index\.tsx$/,'art.tsx');
  }
  const {default:ts}=await import('typescript');
  const text=pending.get(entry)??sourceText(directory,entry);
  const root=ts.createSourceFile(entry,text,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);
  const exp=root.statements.find(t=>ts.isExportAssignment(t))?.expression;
  if(!exp||!ts.isObjectLiteralExpression(exp))throw Error('组件入口需要显式 export default {组件名}');
  const keep=exp.properties.filter(t=>t.name&&components.some(c=>c.name===t.name.text));
  if(keep.length!==components.length)throw Error('无法独立识别组件导出');
  pending.set(entry,text.slice(0,exp.getStart())+'{'+keep.map(t=>t.getText()).join(',')+'}'+text.slice(exp.end));
  const art=projectArt(directory,{art:entry},pending);
  const result=await build({entryPoints:['portable-entry'],
    write:false,bundle:true,format:'esm',jsx:'automatic',treeShaking:true,legalComments:'none',
    plugins:[bridge,{name:'portable-react',setup(b){
      b.onResolve({filter:/^(react|react\/jsx-runtime)$/},a=>({path:a.path,external:true}));
    }},...art.plugins]});
  const source=result.outputFiles[0].text;
  validateSource(source);
  return {components,source};
}
export function validateSource(source){
  if(typeof source!=='string'||Buffer.byteLength(source)>240000||
    /(?:\b(?:require|import)\s*\(|\b(?:eval|Function|fetch|XMLHttpRequest|WebSocket|Worker|process|globalThis|localStorage|sessionStorage|navigator)\b|https?:\/\/|file:\/\/)/.test(source))
    throw Error('绘制源码含外部依赖或不支持的接口');
}
export async function stageDrawing(directory,doc,part){
  const {components,source}=part.drawing;
  validateSource(source);
  const suffix=createHash('sha256').update(JSON.stringify(components)).update(source).digest('hex').slice(0,16);
  const names=new Map(components.map((c,i)=>[c.name,'Portable'+suffix+'_'+i]));
  const mapped=components.map(c=>({...c,name:names.get(c.name)}));
  const files={'drawings/component.js':source,'drawings/art.tsx':"import parts from './component';\nexport default {"+
    [...names].map(([k,v])=>v+':parts['+JSON.stringify(k)+']').join(',')+'};'};
  const remapped=structuredClone(part);
  for(const {layer} of remapped.layers)if(names.has(layer.component))layer.component=names.get(layer.component);
  if(mapped.every(c=>doc.manifest.agentComponents?.includes(c.name)))return {manifest:doc.manifest,part:remapped};
  const {next,sources}=attachDrawings(directory,doc,{components:mapped},files);
  const art=projectArt(directory,next.manifest,sources);
  await build({entryPoints:['portable-entry'],bundle:true,write:false,jsx:'automatic',plugins:[bridge,...art.plugins]});
  rememberArt(directory,next.manifest,sources);
  return {manifest:next.manifest,part:remapped};
}
