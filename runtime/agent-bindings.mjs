import {trajectoryFrames} from './creation-evidence.mjs';
import {PNG} from 'pngjs';
import {parse} from '@babel/parser';
import {layerFrame,layerGraph,sourceToFrame} from '../src/layers.mjs';

const repair='。请把每个素材实例拆为独立的 kind:image 或 video 图层，用 path/paths 绑定原件，复合对象用 parts + repeat 分组。全部改用原生层时设 components:[]，单对象特效组件只用可编辑的 content.asset 和传入的 assetUrl。';

// Look at literals, not comments or JSX text. This also catches helper modules
// and branches that are not active on any of the sampled frames.
function embeddedPath(value,paths){
  let file=value.trim().replace(/^url\(\s*['"]?(.*?)['"]?\s*\)$/i,'$1');
  if(paths.has(file))return file;
  file=file.split(/[?#]/)[0];
  try{file=decodeURIComponent(file)}catch{}
  file=file.replace(/^\.?\//,'');
  if(paths.has(file))return file;
  file=file.replace(/^assets\//,'');
  if(paths.has(file))return file;
  if(file.includes('\0')&&/\.[a-z0-9]{2,5}$/i.test(file)){
    const [prefix,...rest]=file.split('\0');
    const suffix=rest.pop();
    if(prefix||rest.length){
      for(const path of paths){
        if(!path.startsWith(prefix)||!path.endsWith(suffix))continue;
        let at=prefix.length;
        for(const part of rest){
          const index=path.indexOf(part,at);
          if(index<0){at=Infinity;break}
          at=index+part.length;
        }
        if(at<=path.length-suffix.length)return path;
      }
    }
  }
}
export function checkDrawingBindings(scene,components,files,inventory){
  const custom=new Map(components.map(c=>[c.name,c]));
  const layers=scene.objects.filter(n=>custom.has(n.component)&&!n.group&&!n.audio);
  if(!layers.length)return [];
  const paths=new Set(inventory.map(f=>f.path));
  function check(value,where){
    if(typeof value!=='string')return;
    const path=embeddedPath(value,paths);
    if(path)throw Error(where+' 内嵌了素材路径 '+path+repair);
  }
  for(const n of layers){
    const c=custom.get(n.component);
    if(n.content?.asset&&!c.content?.asset?.editable)
      throw Error(n.id+' 的素材槽未开放替换'+repair);
    for(const [k,v] of Object.entries(c.props??{}))check(n.props?.[k]??v.default,n.id+'.props.'+k);
  }
  if(!paths.size)return layers;
  for(const [file,source] of Object.entries(files)){
    const tree=parse(source,{sourceType:'module',plugins:file.endsWith('.ts')?['typescript']:['jsx','typescript']});
    function visit(node){
      if(!node?.type||node.type==='ImportDeclaration'||node.type==='TSLiteralType')return;
      if(node.type==='StringLiteral'||node.type==='TemplateLiteral'){
        check(node.type==='StringLiteral'?node.value:node.quasis.map(q=>q.value.cooked).join('\0'),file+':'+node.loc.start.line);
      }
      for(const key of Object.keys(node)){
        const child=node[key];
        if(Array.isArray(child))child.forEach(visit);
        else if(child?.type)visit(child);
      }
    }
    visit(tree.program);
  }
  return layers;
}

// Runs only in the disposable review page. Retain source URLs per canvas,
// including offscreen buffers, without changing playback or exported pixels.
export function traceDrawingMedia(){
  const draws=new WeakMap(),labels=new WeakMap(),centers=new WeakMap();
  const proto=CanvasRenderingContext2D.prototype;
  const {reset,drawImage,fillText}=proto;
  proto.reset=function(){
    draws.delete(this.canvas);
    labels.delete(this.canvas);
    centers.delete(this.canvas);
    return reset.call(this);
  };
  // Count distinct labelled shapes, not individual paths or glyphs. A
  // particle field or a paragraph alone says nothing about editability.
  const position=(ctx,x,y)=>{
    const p=ctx.getTransform().transformPoint({x,y});
    return Math.round(p.x)+','+Math.round(p.y);
  };
  for(const name of ['arc','ellipse','rect','roundRect','fillRect']){
    const method=proto[name];
    proto[name]=function(x,y,w,h,...args){
      const result=method.call(this,x,y,w,h,...args);
      const points=centers.get(this.canvas)??new Set();
      const round=name==='arc'||name==='ellipse';
      if(points.size<2048&&this.globalAlpha>0){
        points.add(position(this,round?x:x+w/2,round?y:y+h/2));
        centers.set(this.canvas,points);
      }
      return result;
    };
  }
  proto.fillText=function(text,x,y,...rest){
    const result=fillText.call(this,text,x,y,...rest);
    if(this.globalAlpha>0&&String(text).trim()){
      const positions=labels.get(this.canvas)??new Set();
      if(positions.size<2048){
        positions.add(position(this,x,y));
        labels.set(this.canvas,positions);
      }
    }
    return result;
  };
  proto.drawImage=function(source,...args){
    const result=drawImage.call(this,source,...args);
    const urls=draws.get(this.canvas)??[];
    if(this.globalAlpha>0&&urls.length<2048){
      const src=source.currentSrc||source.src;
      if(src)urls.push(src);
      else if(draws.has(source))urls.push(...draws.get(source).slice(0,2048-urls.length));
      draws.set(this.canvas,urls);
    }
    return result;
  };
  window.vidbricksDrawingMedia=canvas=>{
    const marks=labels.get(canvas)??new Set();
    const items=[...marks].filter(p=>centers.get(canvas)?.has(p)).length;
    return {urls:draws.get(canvas)??[],labels:marks.size,items};
  };
}

export function renderedMedia(planes){
  const active=new Map(planes),result=[];
  for(const root of document.querySelectorAll('#stage > div > [data-layer]')){
    const id=root.dataset.layer;
    if(!active.has(id))continue;
    const paths=[];
    const styled=!!root.querySelector('style');
    let labels=0,items=0;
    function record(url){
      if(!url||url.startsWith('#'))return;
      const path=new URL(url,location.href).pathname;
      if(path.startsWith('/assets/'))paths.push(decodeURIComponent(path.slice(8)));
      else if(/^(data|blob):/.test(url))labels++;
    }
    // Follow local paint-server references only from rendered elements.
    // An unused definition is not a binding. Repeated uses still count.
    const stack=new Set(),empty=new Set();
    function reference(url){
      // One more media use than slots already proves a mismatch. Stop
      // expanding nested uses at that point, including recursive symbols.
      if(!url?.startsWith('#')||paths.length>active.get(id))return;
      const ref=document.getElementById(url.slice(1));
      if(!ref||!root.contains(ref)||stack.has(ref)||empty.has(ref))return;
      const before=paths.length;
      stack.add(ref);
      function walk(el){
        if(el.matches('defs,symbol,mask,clipPath,pattern,filter')&&el!==ref)return;
        if(el!==ref){
          const style=getComputedStyle(el);
          if(style.display==='none'||style.opacity==='0'||style.visibility==='hidden')return;
        }
        collect(el);
        for(const child of el.children)walk(child);
      }
      walk(ref);
      stack.delete(ref);
      if(before===paths.length)empty.add(ref);
    }
    function collect(node){
      if(node instanceof HTMLCanvasElement){
        const media=window.vidbricksDrawingMedia(node);
        for(const url of media.urls)record(url);
        labels+=media.labels;
        items+=media.items;
      }else if(node.matches('img,video'))record(node.currentSrc||node.src);
      else if(node.matches('image,feImage'))record(node.href.baseVal);
      else if(node.matches('use'))reference(node.href.baseVal);
      if(styled||node.matches('[style],[class],[mask],[filter],[fill],[stroke]')){
        const css=getComputedStyle(node);
        for(const field of [css.backgroundImage,css.maskImage,css.filter,
          node.hasAttribute('fill')?css.fill:'',node.hasAttribute('stroke')?css.stroke:'']){
          for(const match of field.matchAll(/url\("([^"]+)"\)/g)){
            if(match[1].startsWith('#'))reference(match[1]);
            else record(match[1]);
          }
        }
      }
    }
    if(root.matches('canvas'))collect(root);
    for(const node of root.querySelectorAll(styled?'*':'img,video,image,feImage,use,canvas,[style],[class],[mask],[filter],[fill*="url("],[stroke*="url("]')){
      if(!node.closest('defs,symbol,mask,clipPath,pattern,filter')&&node.checkVisibility({opacityProperty:true,visibilityProperty:true}))collect(node);
    }
    // Text inside repeated, separately positioned graphical containers is
    // stronger evidence than the number of glyphs, lines or path primitives.
    const siblings=new Map();
    for(const node of root.querySelectorAll('g,div,li')){
      if(!node.textContent.trim()||!node.checkVisibility({opacityProperty:true,visibilityProperty:true}))continue;
      const svg=node.localName==='g';
      if(svg&&!node.querySelector(':scope > text'))continue;
      if(!svg&&node.children.length>1)continue;
      if(!node.querySelector(':scope > :is(path,rect,circle,ellipse,polygon,svg,use)')&&
        (svg||getComputedStyle(node).backgroundColor==='rgba(0, 0, 0, 0)'))continue;
      const {x,y,width,height}=node.getBoundingClientRect();
      if(width===0||height===0)continue;
      const positions=siblings.get(node.parentNode)??new Set();
      positions.add(Math.round(x)+','+Math.round(y));
      siblings.set(node.parentNode,positions);
    }
    for(const positions of siblings.values())items=Math.max(items,positions.size);
    result.push({id,paths,labels,items});
  }
  return result;
}

// A canvas plane may batch consecutive editable layers. Check its actual
// bindings as a multiset, so sharing a renderer or a file remains legal.
export function mediaAudit(scene,layers,components,values={}){
  const custom=new Set(layers.map(n=>n.id));
  const canvas=new Set(components.filter(c=>c.renderer==='canvas').map(c=>c.name));
  const graph=layerGraph(scene,values);
  const pending=new Set(),seen=new Set(),details=new Map();
  return {
    async inspect(page,frame){
      const planes=new Map();
      let last;
      for(const row of layerFrame(graph,values,frame).rows){
        if(!row.visible||row.audio||(row.group&&!row.size))continue;
        const separate=canvas.has(row.component)&&(row.blendMode||[row,...graph.ancestors(row)].some(n=>n.effects?.length));
        if(!canvas.has(row.component)||row.component!==last?.component||separate||last.separate){
          last={id:row.id,component:row.component,assets:[],count:0,separate};
          if(custom.has(row.id))planes.set(row.id,last);
        }
        last.count++;
        if(row.content?.asset)last.assets.push(row);
      }
      if(!planes.size)return;
      const slots=[...planes].map(([id,plane])=>[id,plane.assets.length]);
      for(const {id,paths,items,labels} of await page.evaluate(renderedMedia,slots)){
        const {component,assets,count}=planes.get(id);
        // Glyph clusters and repeated decorations are not proof of distinct subjects.
        const marks=Math.max(items,labels);
        if(marks>count&&marks>(details.get(id)?.marks??0))details.set(id,{id,frame,layers:count,marks});
        const boundPaths=new Set(assets.map(n=>n.content.asset.default));
        for(const n of assets)pending.add(n.id);
        for(const path of paths){
          const index=assets.findIndex(n=>n.content.asset.default===path);
          if(index<0&&boundPaths.has(path))continue;
          if(index<0)throw Error('第 '+frame+' 帧，图层 '+id+'（'+component+'）绘制了 '+paths.length+' 处素材，'+path+' 没有对应的独立绑定'+repair);
          const [n]=assets.splice(index,1);
          seen.add(n.id);
        }
      }
    },
    finish(){
      for(const id of pending)if(!seen.has(id))
        throw Error('图层 '+id+' 声明了素材，但抽检未绘制对应原件'+repair);
      return [...details.values()].slice(0,24);
    }
  };
}

// The usual quartiles can all miss an entrance, exit or short-lived child.
// Only seek extra frames for unresolved subjects. Key times are source times.
function* subjectFrames(graph,node){
  const {cutIn,cutOut}=node;
  const tried=new Set();
  function* probe(f){
    if(Number.isInteger(f)&&f>=cutIn&&f<cutOut&&!tried.has(f)){
      tried.add(f);
      yield f;
    }
  }
  for(const t of [.5,.25,.75,0])yield* probe(cutIn+Math.floor((cutOut-cutIn)*t));
  yield* probe(cutOut-1);
  const cues=new Set(),transitions=new Set();
  function collect(n,descend){
    if(n.invisible||n.audio||n.cutIn>=n.cutOut)return;
    if(descend&&n!==node&&!n.group)cues.add(Math.floor((n.cutIn+n.cutOut-1)/2));
    for(const f of trajectoryFrames(n))if(f>=cutIn&&f<cutOut)transitions.add(f);
    for(const k of n.keys??[]){
      const f=sourceToFrame(n,k.f);
      if(k.opacity>0&&f>=cutIn&&f<cutOut)cues.add(f);
    }
    if(descend)for(const child of graph.children.get(n.id)??[])collect(child,true);
  }
  collect(node,true);
  for(const parent of graph.ancestors(node))collect(parent,false);
  // Never displace a previously tested key with an interpolated position.
  for(const candidates of [cues,transitions]){
    const ordered=[...candidates].filter(f=>!tried.has(f)).sort((a,b)=>a-b);
    const count=Math.min(8,ordered.length);
    for(let i=0;i<count;i++)yield* probe(ordered[Math.floor((i+.5)*ordered.length/count)]);
  }
}

// A transparent, isolated render proves that each expected subject actually
// paints pixels. Batched Canvas painters receive only this subject's inputs.
export async function verifySubjects(page,scene,subjects,signal,values={}){
  const graph=layerGraph(scene,values);
  function fail(object,frame,reason){
    const message='图层 '+object+' 第 '+frame+' 帧 '+reason;
    throw Object.assign(Error(message),{issue:{code:'TRACK_BINDING',object,frame,reason,
      fix:'请按实例绑定独立图层，绘制时使用该实例的可见性和变换'}});
  }
  for(const id of subjects)if(!graph.nodes.has(id))fail(id,0,'找不到主体图层');
  const scale=Math.min(1,384/Math.max(scene.width,scene.height));
  const w=Math.ceil(scene.width*scale),h=Math.ceil(scene.height*scale);
  // Reuse one browser and read back tiles together. Canvas and video must
  // copy decoded pixels synchronously before the next isolated seek.
  const probes=new Map(subjects.map(id=>[id,subjectFrames(graph,graph.nodes.get(id))]));
  const issues=new Map();
  const evidence=[];
  let pending=[...probes.keys()];
  while(pending.length){
    const retry=[];
    for(let start=0;start<pending.length;start+=16){
      signal?.throwIfAborted();
      const batch=pending.slice(start,start+16).flatMap(id=>{
        const frame=probes.get(id).next().value;
        if(frame===undefined){
          const issue=issues.get(id);
          fail(id,issue?.frame??graph.nodes.get(id).cutIn,issue?.reason??'单独抽检无可见像素，请检查空挂、透明度和位置');
        }
        return [{id,frame},{id,frame,move:true}];
      });
      await page.evaluate(async({batch,w,h,scale})=>{
        const stage=document.querySelector('#stage');
        document.querySelector('#trackReview')?.remove();
        const sheet=document.createElement('div');
        sheet.id='trackReview';document.body.append(sheet);
        stage.style.visibility='visible';
        const loads=[];
        for(const [i,{id,frame,move}] of batch.entries()){
          await window.seekFrame(frame,id,move);
          const tile=document.createElement('div');
          Object.assign(tile.style,{position:'absolute',overflow:'hidden',left:(i%4*w)+'px',top:Math.floor(i/4)*h+'px',width:w+'px',height:h+'px'});
          const root=stage.firstElementChild,copy=root.cloneNode(true);
          Object.assign(copy.style,{transformOrigin:'0 0',transform:'scale('+scale+')'});
          const media=root.querySelectorAll('canvas,video');
          copy.querySelectorAll('canvas,video').forEach((node,k)=>{
            const src=media[k],canvas=document.createElement('canvas');
            canvas.width=src.videoWidth||src.width;canvas.height=src.videoHeight||src.height;
            canvas.style.cssText=src.style.cssText;
            canvas.getContext('2d').drawImage(src,0,0);node.replaceWith(canvas);
          });
          // Cloned masks must resolve URL fragments within their own tile,
          // never against the hidden stage or an earlier pose in the sheet.
          const scope=copy.querySelector('svg [id]')?tile.attachShadow({mode:'open'}):tile;
          scope.append(copy);sheet.append(tile);
          for(const img of copy.querySelectorAll('img'))loads.push(img.decode());
          for(const img of copy.querySelectorAll('svg image,svg feImage')){
            const src=img.href.baseVal;
            if(!src||src.startsWith('#'))continue;
            const probe=new Image();
            probe.src=src;
            loads.push(probe.decode());
          }
        }
        stage.style.visibility='hidden';
        await Promise.all(loads);
      },{batch,w,h,scale});
      const clip={x:0,y:0,width:w*Math.min(batch.length,4),height:h*Math.ceil(batch.length/4)};
      const png=PNG.sync.read(await page.screenshot({type:'png',omitBackground:true,clip,optimizeForSpeed:true}));
      for(const [i,{id,frame}] of batch.entries()){
        if(i%2)continue;
        let pixels=0,different=false;
        for(let y=0;y<h;y++)for(let x=0;x<w;x++){
          const at=4*((Math.floor(i/4)*h+y)*png.width+i%4*w+x);
          if(png.data[at+3])pixels++;
          const shifted=at+4*w;
          if(!different)for(let c=0;c<4;c++){
            if(png.data[at+c]!==png.data[shifted+c]){different=true;break;}
          }
        }
        // A close-up or an opaque background can move without changing its alpha mask.
        if(pixels&&different){
          const n=graph.nodes.get(id);
          evidence.push({id,from:n.cutIn,to:n.cutOut,visibleAndMovableAt:frame});
          continue;
        }
        if(pixels&&!issues.has(id))issues.set(id,{frame,reason:'单独移动后像素未变化'});
        retry.push(id);
      }
    }
    pending=retry;
  }
  return evidence;
}
