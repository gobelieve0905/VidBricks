import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {parse} from '@babel/parser';

// Code videos normally keep a scene.json next to src/Stage.tsx.  A user can
// also hand us a TS/TSX/JS file that contains the scene object.  This module
// only evaluates literals and local constant references.  It never executes
// the supplied source, imports modules, or calls arbitrary functions.
export const codeSourceReconstructionProvider='code-source-reconstruction';
const sourceExtensions=new Set(['.json','.js','.jsx','.ts','.tsx','.mjs','.cjs']);
const maxSourceFiles=128;
const maxSourceBytes=4*1024*1024;
const shapeKinds=new Set(['shape','rectangle','rect','ellipse','circle','rounded-rectangle','roundedRect']);

const sha256=value=>createHash('sha256').update(value).digest('hex');
const textDigest=file=>sha256(fs.readFileSync(file));
const isFile=file=>fs.lstatSync(file,{throwIfNoEntry:false})?.isFile()??false;
const isDirectory=file=>fs.lstatSync(file,{throwIfNoEntry:false})?.isDirectory()??false;

function sceneProgram(value) {
  if(!value||typeof value!=='object'||Array.isArray(value))return undefined;
  if(Array.isArray(value.objects))return value;
  if(value.scene&&typeof value.scene==='object'&&Array.isArray(value.scene.objects))return value.scene;
  if(Array.isArray(value.compositions))return value.compositions.find(row=>row&&Array.isArray(row.objects));
  return undefined;
}

function sourceFiles(source) {
  if(isFile(source))return [source];
  if(!isDirectory(source))return [];
  const rows=[];
  const visit=directory=>{
    if(rows.length>=maxSourceFiles)return;
    for(const entry of fs.readdirSync(directory,{withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name))) {
      if(entry.name.startsWith('.')||entry.name==='node_modules'||entry.name==='dist'||entry.name==='build')continue;
      const file=path.join(directory,entry.name);
      if(entry.isDirectory())visit(file);
      else if(entry.isFile()&&sourceExtensions.has(path.extname(entry.name).toLowerCase()))rows.push(file);
      if(rows.length>=maxSourceFiles)return;
    }
  };
  visit(source);
  const priority=file=>{
    const name=path.basename(file).toLowerCase();
    if(name==='scene.json')return 0;
    if(name==='scene.ts'||name==='scene.tsx'||name==='scene.js'||name==='scene.jsx')return 1;
    if(name==='index.tsx'||name==='index.ts'||name==='index.js')return 2;
    if(name==='stage.tsx'||name==='stage.ts'||name==='stage.jsx')return 3;
    return 4;
  };
  return rows.sort((a,b)=>priority(a)-priority(b)||a.localeCompare(b));
}

function literalKey(node) {
  if(node?.type==='Identifier')return node.name;
  if(node?.type==='StringLiteral')return node.value;
  if(node?.type==='NumericLiteral')return String(node.value);
  return undefined;
}

function staticValue(node,env,stack=new Set()) {
  if(!node)return undefined;
  switch(node.type) {
    case 'StringLiteral': case 'NumericLiteral': case 'BooleanLiteral': return node.value;
    case 'NullLiteral': return null;
    case 'Identifier':
      if(node.name==='undefined')return undefined;
      if(node.name==='NaN')return NaN;
      if(node.name==='Infinity')return Infinity;
      if(!env.has(node.name)||stack.has(node.name))return undefined;
      return staticValue(env.get(node.name),env,new Set([...stack,node.name]));
    case 'TemplateLiteral': {
      let result='';
      for(let i=0;i<node.quasis.length;i++) {
        result+=node.quasis[i].value.cooked??node.quasis[i].value.raw;
        if(i<node.expressions.length) {
          const value=staticValue(node.expressions[i],env,stack);
          if(value===undefined)return undefined;
          result+=String(value);
        }
      }
      return result;
    }
    case 'ArrayExpression': {
      const output=[];
      for(const item of node.elements) {
        if(item?.type==='SpreadElement') {
          const spread=staticValue(item.argument,env,stack);
          if(!Array.isArray(spread))return undefined;
          output.push(...spread);
        } else {
          const value=staticValue(item,env,stack);
          if(value===undefined&&item?.type!=='Identifier')return undefined;
          output.push(value);
        }
      }
      return output;
    }
    case 'ObjectExpression': {
      const output={};
      for(const property of node.properties??[]) {
        if(property.type==='SpreadElement') {
          const spread=staticValue(property.argument,env,stack);
          if(!spread||typeof spread!=='object'||Array.isArray(spread))return undefined;
          Object.assign(output,spread);
          continue;
        }
        if(property.type!=='ObjectProperty'||property.computed)continue;
        const key=literalKey(property.key);
        if(key===undefined)continue;
        const value=staticValue(property.value,env,stack);
        if(value===undefined&&property.value?.type!=='Identifier'&&property.value?.type!=='UnaryExpression')return undefined;
        output[key]=value;
      }
      return output;
    }
    case 'UnaryExpression': {
      const value=staticValue(node.argument,env,stack);
      if(value===undefined)return undefined;
      if(node.operator==='+')return +value;
      if(node.operator==='-')return -value;
      if(node.operator==='!')return !value;
      if(node.operator==='~')return ~value;
      return undefined;
    }
    case 'BinaryExpression': {
      const left=staticValue(node.left,env,stack),right=staticValue(node.right,env,stack);
      if(left===undefined||right===undefined)return undefined;
      switch(node.operator) {
        case '+':return left+right; case '-':return left-right; case '*':return left*right;
        case '/':return left/right; case '%':return left%right; case '**':return left**right;
        case '==':return left==right; case '===':return left===right; case '!=':return left!=right; case '!==':return left!==right;
        case '<':return left<right; case '<=':return left<=right; case '>':return left>right;
        case '>=':return left>=right; default:return undefined;
      }
    }
    case 'LogicalExpression': {
      const left=staticValue(node.left,env,stack);
      if(left===undefined)return undefined;
      if(node.operator==='&&')return left?staticValue(node.right,env,stack):left;
      if(node.operator==='||')return left||staticValue(node.right,env,stack);
      if(node.operator==='??')return left??staticValue(node.right,env,stack);
      return undefined;
    }
    case 'ConditionalExpression': {
      const test=staticValue(node.test,env,stack);
      if(test===undefined)return undefined;
      return staticValue(test?node.consequent:node.alternate,env,stack);
    }
    case 'TSAsExpression': case 'TSTypeAssertion': case 'TypeCastExpression':
      return staticValue(node.expression,env,stack);
    case 'ParenthesizedExpression': return staticValue(node.expression,env,stack);
    default:return undefined;
  }
}

function jsxLiteral(node,env) {
  if(!node)return undefined;
  if(node.type==='StringLiteral')return node.value;
  if(node.type==='JSXExpressionContainer')return staticValue(node.expression,env);
  return undefined;
}

function jsxObjects(ast,env) {
  const rows=[];
  walk(ast,node=>{
    if(node.type!=='JSXElement')return;
    const name=node.openingElement?.name?.name;
    const kind=name&&(/^(?:title|text|caption)$/i.test(name)?'text':/^(?:image|img|artwork|bitmap)$/i.test(name)?'image':/^(?:video|clip)$/i.test(name)?'video':/^(?:shape|rect|rectangle|ellipse|circle|tile|platform)$/i.test(name)?'shape':undefined);
    if(!kind)return;
    const row={kind,component:name};
    for(const attribute of node.openingElement.attributes??[]) {
      if(attribute.type!=='JSXAttribute')continue;
      const key=attribute.name?.name,value=jsxLiteral(attribute.value,env);
      if(value===undefined)continue;
      if(key==='src'||key==='asset')row.path=value;
      else if(key==='x'||key==='y'||key==='width'||key==='height'||key==='from'||key==='to'||key==='opacity'||key==='fontSize')row[key]=value;
      else if(key==='id'||key==='name'||key==='text'||key==='color'||key==='parentId'||key==='kind')row[key]=value;
    }
    if(row.x!==undefined&&row.y!==undefined)row.pivot=[row.x,row.y];
    if(row.width!==undefined&&row.height!==undefined)row.size=[row.width,row.height];
    if(row.id===undefined)row.id='jsx-layer-'+(rows.length+1);
    rows.push(row);
  });
  return rows;
}

function walk(node,visit) {
  if(!node||typeof node!=='object')return;
  visit(node);
  for(const value of Object.values(node)) {
    if(!value||value===node||typeof value!=='object')continue;
    if(Array.isArray(value))for(const child of value)walk(child,visit);
    else if(value.type)walk(value,visit);
  }
}

function parseSourceText(text,file) {
  if(path.extname(file).toLowerCase()==='.json') {
    try { return {value:JSON.parse(text),format:'json',warnings:[]}; }
    catch(error) { return {value:undefined,format:'json',warnings:['JSON 解析失败：'+error.message]}; }
  }
  let ast;
  try {
    ast=parse(text,{sourceType:'unambiguous',plugins:['typescript','jsx','topLevelAwait','objectRestSpread','optionalChaining','numericSeparator']});
  } catch(error) {
    return {value:undefined,format:'script',warnings:['源码语法无法静态解析：'+error.message]};
  }
  const env=new Map();
  walk(ast,node=>{
    if(node.type==='VariableDeclarator'&&node.id?.type==='Identifier'&&node.init)env.set(node.id.name,node.init);
  });
  const candidates=[];
  walk(ast,node=>{
    if(node.type==='ObjectExpression') {
      const value=staticValue(node,env);
      if(value&&Array.isArray(value.objects))candidates.push(value);
    }
    if(node.type==='ArrayExpression') {
      const value=staticValue(node,env);
      if(Array.isArray(value)&&value.some(item=>item&&typeof item==='object'&&('id' in item||'kind' in item||'component' in item)))
        candidates.push({objects:value});
    }
  });
  const value=candidates.sort((a,b)=>(b.objects?.length??0)-(a.objects?.length??0))[0];
  if(value)return {value,format:'script',warnings:[]};
  const jsx=jsxObjects(ast,env);
  return {value:jsx.length?{objects:jsx}:undefined,format:'script',warnings:jsx.length?[]:['没有找到含 objects 的静态场景']};
}

function finiteNumber(value,fallback) { return Number.isFinite(Number(value))?Number(value):fallback; }
function layerId(value,index) {
  let id=String(value??`code-layer-${index+1}`).trim().replace(/[^a-zA-Z0-9:_-]/g,'-');
  if(!/^[a-zA-Z0-9]/.test(id))id='code-'+id;
  return id.slice(0,80)||`code-layer-${index+1}`;
}
function clampFrame(value,fallback,max) {
  const n=Number(value);
  return Number.isSafeInteger(n)?Math.min(max,Math.max(0,n)):fallback;
}
function boxFrom(row,width,height) {
  const raw=row.bbox??row.bounds;
  if(Array.isArray(raw)&&raw.length===4&&raw.every(v=>Number.isFinite(Number(v)))) {
    const [x,y,w,h]=raw.map(Number);
    if(w>0&&h>0)return {x,y,width:w,height:h};
  }
  if(raw&&typeof raw==='object') {
    const x=Number(raw.x),y=Number(raw.y),w=Number(raw.width),h=Number(raw.height);
    if([x,y,w,h].every(Number.isFinite)&&w>0&&h>0)return {x,y,width:w,height:h};
  }
  if(Array.isArray(row.size)&&row.size.length===2) {
    const w=finiteNumber(row.size[0],0),h=finiteNumber(row.size[1],0);
    const pivot=Array.isArray(row.pivot)?row.pivot:[width/2,height/2];
    if(w>0&&h>0&&pivot.every(v=>Number.isFinite(Number(v))))return {x:Number(pivot[0])-w/2,y:Number(pivot[1])-h/2,width:w,height:h};
  }
  return undefined;
}
function assetPath(row) {
  const slot=row.content?.asset;
  return typeof row.asset==='string'?row.asset:
    typeof row.path==='string'?row.path:
    typeof slot?.default==='string'?slot.default:
    Array.isArray(row.paths)&&typeof row.paths[0]==='string'?row.paths[0]:undefined;
}
function contentText(row) {
  if(typeof row.text==='string')return row.text;
  if(typeof row.content?.text==='string')return row.content.text;
  return undefined;
}
function normalizeKind(row) {
  const raw=String(row.kind??row.type??'').toLowerCase();
  const component=String(row.component??'').toLowerCase();
  if(raw==='text'||raw==='title'||component==='title'||component==='caption'||contentText(row)!==undefined)return 'text';
  if(raw==='image'||raw==='artwork'||raw==='bitmap'||component==='artwork'||component==='image')return 'image';
  if(raw==='video'||component==='video')return 'video';
  if(shapeKinds.has(raw)||['shape','rectangle','ellipse','disc','tile','plane','platform','backdrop'].includes(component))return 'shape';
  if(raw==='group'||component==='group'||row.group===true)return 'group';
  const asset=assetPath(row);
  if(typeof asset==='string'&&/\.(?:mp4|m4v|webm|mov)$/i.test(asset))return 'video';
  if(typeof asset==='string'&&/\.(?:png|jpe?g|gif|webp|avif|svg)$/i.test(asset))return 'image';
  return 'unknown';
}
function trackingFromKeys(row,bbox,range) {
  if(!bbox||!Array.isArray(row.keys)||row.keys.length<2)return undefined;
  const pivot=Array.isArray(row.pivot)?row.pivot:[bbox.x+bbox.width/2,bbox.y+bbox.height/2];
  const observations=[];
  for(const key of row.keys) {
    const frame=Number(key?.f);
    if(!Number.isSafeInteger(frame)||frame<range[0]||frame>=range[1])continue;
    const sx=finiteNumber(key.scaleX,finiteNumber(key.scale,100))/100;
    const sy=finiteNumber(key.scaleY,finiteNumber(key.scale,100))/100;
    if(!(sx>0&&sy>0))continue;
    const cx=Number(pivot[0])+finiteNumber(key.x,0),cy=Number(pivot[1])+finiteNumber(key.y,0);
    observations.push({frame,bbox:{x:cx-bbox.width*sx/2,y:cy-bbox.height*sy/2,width:bbox.width*sx,height:bbox.height*sy},visible:finiteNumber(key.opacity,100)>0,confidence:1});
  }
  return observations.length>1?{provider:codeSourceReconstructionProvider,status:'tracked',method:'source-keys',observations}:undefined;
}
function normalizeElement(row,index,{frameCount,width,height,assetBase}) {
  if(!row||typeof row!=='object'||Array.isArray(row))return undefined;
  const kind=normalizeKind(row),text=contentText(row),asset=assetPath(row);
  const id=layerId(row.id,index);
  if(!id||id==='source-video')return undefined;
  const from=Math.min(Math.max(0,frameCount-1),clampFrame(row.from,0,frameCount));
  const to=Math.min(frameCount,Math.max(from+1,clampFrame(row.to,frameCount,frameCount)));
  const range=[from,to];
  const bbox=boxFrom(row,width,height);
  const representation=kind==='unknown'||kind==='group'?'structural-only':'reconstructed';
  const color=row.color??row.content?.color??row.props?.tint??row.props?.fill;
  const tracking=trackingFromKeys(row,bbox,range);
  const component=kind==='text'?'Title':kind==='image'?'Artwork':kind==='video'?'Video':kind==='shape'?'Shape':row.component??null;
  const props=row.props?structuredClone(row.props):undefined;
  if(props&&props.tint===undefined&&typeof props.fill==='string')props.tint=props.fill;
  const element={id,name:String(row.name??id).trim()||id,kind,component,parentId:row.parentId??null,
    bbox,sourceFrameRange:range,confidence:1,recognitionStatus:'observed',representation,
    // A literal source object is a reconstruction candidate. It still needs
    // the same move/hide render check as a pixel-recognized object before we
    // call it independently editable.
    editability:'unverified',asset,assetBase,text,color,
    props,evidence:[],controls:[],tracking};
  if(kind==='image'||kind==='video')element.asset=asset;
  return element;
}

function sourceRoot(source) { return isFile(source)?path.dirname(source):source; }

export function reconstructCodeSource({source,frameCount=1,width=1920,height=1080}={}) {
  if(typeof source!=='string'||!source.trim())return {provider:codeSourceReconstructionProvider,status:'unavailable',elements:[],files:[],warnings:['未提供代码源']};
  frameCount=Math.max(1,Math.floor(Number(frameCount)||1));
  width=Number.isFinite(Number(width))?Number(width):1920;
  height=Number.isFinite(Number(height))?Number(height):1080;
  const resolved=path.resolve(source),files=sourceFiles(resolved);
  if(!files.length)return {provider:codeSourceReconstructionProvider,status:'unavailable',sourcePath:resolved,elements:[],files:[],warnings:['找不到可解析的代码源']};
  let totalBytes=0; const entries=[]; const warnings=[]; let program;
  for(const file of files) {
    const stat=fs.statSync(file); totalBytes+=stat.size;
    if(totalBytes>maxSourceBytes){warnings.push('代码源超过静态解析大小限制');break;}
    const text=fs.readFileSync(file,'utf8');
    entries.push({path:path.relative(resolved,file)||path.basename(file),bytes:stat.size,sha256:sha256(text)});
    const parsed=parseSourceText(text,file); warnings.push(...parsed.warnings.map(message=>`${path.relative(resolved,file)}：${message}`));
    if(!program)program=sceneProgram(parsed.value);
  }
  const rows=program?.objects??[];
  const elements=rows.map((row,index)=>normalizeElement(row,index,{frameCount,width,height,assetBase:sourceRoot(resolved)})).filter(Boolean);
  const recognized=elements.filter(row=>row.representation==='reconstructed');
  return {provider:codeSourceReconstructionProvider,status:recognized.length?'reconstructed':elements.length?'partial':'unavailable',sourcePath:resolved,
    sourceRoot:sourceRoot(resolved),sourceDigest:sha256(entries.map(row=>row.path+'\0'+row.sha256).join('\0')),
    files:entries,elements,warnings,program:program?{name:program.name??null,objects:rows.length}:undefined};
}

// Preserve the exact source inputs inside the new project.  This makes a
// reconstructed project portable even when the original creative workspace is
// later moved or deleted.  Binary assets remain referenced and are imported by
// the normal reconstruction path.
export function snapshotCodeSource(root,source,{directory='source-code'}={}) {
  if(typeof source!=='string'||!source.trim())return undefined;
  const resolved=path.resolve(source),files=sourceFiles(resolved);
  if(!files.length)return undefined;
  const destination=path.join(root,directory);
  fs.mkdirSync(destination,{recursive:true});
  const sourceRootPath=sourceRoot(resolved);
  const copied=[];
  for(const file of files) {
    const relative=path.relative(sourceRootPath,file);
    const target=path.join(destination,relative);
    fs.mkdirSync(path.dirname(target),{recursive:true});
    fs.copyFileSync(file,target);
    copied.push({path:path.join(directory,relative).replaceAll(path.sep,'/'),bytes:fs.statSync(target).size,sha256:textDigest(target)});
  }
  return {directory,sourcePath:resolved,files:copied,digest:sha256(copied.map(row=>row.path+'\0'+row.sha256).join('\0'))};
}

