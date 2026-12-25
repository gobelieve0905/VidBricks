import {aiService,modelPicker} from './assistant-service.mjs';
import {submission} from './submission.mjs';
import {projectBytes} from '../../../src/project-size.mjs';
import {stars,refineStar} from '../decoration.mjs';
import {parameter,setDetail,detailValue} from '../effect-detail.mjs';
import {extractModule,previewModule,versionModule,moduleChanges} from '../rule-module.mjs';
import {effectBatch} from './effect-batch.mjs';
import {batchEffects,independentEffect,actionVersion} from '../effects.mjs';
import {drawingPreview} from './drawing-preview.mjs';
import {resourceStyle} from './resource-style.mjs';
import {capturePart} from '../portable-part.mjs';
import {layerGraph} from '../../../src/layers.mjs';
import {supportsField,checkEffect,templates,sampleEffects,extractKeys,patchStack} from '../effects.mjs';
import {editResources} from '../../../src/resources.mjs';
import {isMaster} from '../editions.mjs';
import {ui} from '../../../src/language.mjs';
import {button,el,modal,input,field,dropdown} from './forms.mjs';
import {importPart,custom,createPart,anchorTarget} from './custom-parts.mjs';

export function resourceHub({exportMedia,scene,read,select,change,request,error,pause,controls,recent=[]},catalog){
  document.head.append(el('style','',resourceStyle));
  const call=body=>request('/resources',{...body,version:read().version,revision:read().revision});
  let records=recent,writing=Promise.resolve();
  const record=items=>{
    const entries=items.slice(0,40).map(({type,key})=>({type,key}));
    records=[...entries,...records.filter(t=>!entries.some(e=>e.type===t.type&&e.key===t.key))].slice(0,40);
    writing=writing.then(()=>call({action:'recent',items:entries})).catch(error);
  };
  const recentItems=()=>records.map(t=>(t.type==='asset'?catalog.assets:catalog.components).get(t.key)).filter(Boolean);
  function legacy(){
    pause();
    const box=modal('legacyResourceImport',ui('迁移旧版资源','Migrate legacy resources'),'folder');
    const search=input('','search'),list=el('div','publicList');
    search.placeholder=ui('搜索旧版资源','Search legacy items');
    const note=el('p','',ui('导入到当前工程，旧文件保持原样。','Import copies into this project.'));
    box.main.append(note,search,list);box.show();
    let busy=false,rows=[];
    const run=fn=>box.safe(async()=>{
      if(busy)return;
      busy=true;box.main.inert=true;box.warn(ui('正在处理…','Working…'));
      try{await fn();box.warn('');}finally{busy=false;box.main.inert=false;}
    });
    const render=()=>{
      list.replaceChildren();
      for(const item of rows){
        if(!item.name.toLowerCase().includes(search.value.toLowerCase()))continue;
        const row=el('div'),name=el('strong','',item.name);
        const type={image:ui('图片','Image'),video:ui('视频','Video'),audio:ui('音频','Audio'),component:ui('组件','Part')}[item.kind];
        const take=button(ui('导入工程','Import'),run(async()=>{
          const {generation,frame,current}=read();
          const result=await call({action:'take',id:item.id});
          if(result.files.length)catalog.add(result.files);
          if(read().generation!==generation)throw Error(ui('工程已变化，请重新导入','Project changed, import again'));
          if(result.part){
            const bindings=await bindExternal(result.part,current);
            if(bindings===null)return;
            if(read().generation!==generation)throw Error(ui('工程已变化，请重新导入','Project changed, import again'));
            const {doc,root}=importPart(current,scene,frame,{...result,bindings});
            change(doc);select([root],frame);catalog.showParts();
          }else{
            const [file]=result.files;
            if(result.meta&&isMaster(read().choice))change(editResources(current,data=>{
              data.assets[file.path]={...result.meta,name:result.name};
            }));
            record([{type:'asset',key:file.path}]);
          }
          box.dialog.close();
        }),'primary');
        row.append(name,el('small','',type),take);list.append(row);
      }
      if(!list.children.length)list.append(el('p','','没有可迁移的旧版资源'));
    };
    search.oninput=render;
    void run(async()=>{rows=await call({action:'list'});render();})();
  }
  const resources=()=>read().current.manifest.resources?.portable??[];
  function update(fn){
    if(!isMaster(read().choice))throw Error('请在母版中管理资源');
    change(editResources(read().current,data=>fn(data.portable??=[])));
  }
  function store(items){
    const incoming=items.filter(t=>t.part||t.effect).map(t=>t.effect?{...t,effect:independentEffect(t.effect)}:t);
    for(const t of items)for(const row of t.part?.layers??[])for(const f of row.effects??[])
      incoming.push({name:f.name,effect:independentEffect(f),hash:crypto.randomUUID()});
    if(!incoming.length)return;
    update(list=>{
      for(const item of incoming){
        if(list.some(t=>t.hash===item.hash||item.effect&&JSON.stringify(t.effect)===JSON.stringify(item.effect)))continue;
        const copy=structuredClone(item);
        for(let n=2;list.some(t=>t.name===copy.name);n++)copy.name=item.name.slice(0,145)+' ('+n+')';
        list.push(copy);
      }
    });
  }
  function apply(f,ids=catalog.selection,interval=0){
    if(!ids.length)throw Error('请先选择画面图层');
    if(!Number.isFinite(interval)||interval<0||interval>60)throw Error('批量间隔应在 0 至 60 秒之间');
    change(patchStack(read().current,scene.id,ids,(stack,i)=>[...stack,{...f,delay:f.delay+i*interval}]));
  }
  async function bindExternal(part,current){
    if(!part.bindings?.length)return {};
    const box=modal('bindComponent',ui('组件外部依赖','External component dependencies'),'component');
    box.main.append(el('p','',ui('请选择每个外部锚点的处理方式。未绑定时该对象会独立插入，并保留依赖槽信息。','Choose how to handle each external anchor. Unbound objects are inserted independently and keep their dependency slot.')));
    const graph=layerGraph(current.manifest.compositions.find(s=>s.id===scene.id),current.values);
    const fields=[];
    for(const dependency of part.bindings){
      const choices=[['',ui('保持独立','Keep independent')],...graph.all.filter(anchorTarget).map(n=>[n.id,n.name+' · '+n.id])];
      const target=dropdown(choices,'');
      fields.push([dependency.slot,target]);
      box.main.append(field(dependency.slot,dependency.slot+' · '+ui('原锚点：','Source anchor: ')+dependency.name,target));
    }
    const result=await new Promise(resolve=>{
      box.dialog.addEventListener('close',()=>resolve(box.dialog.returnValue==='insert'?Object.fromEntries(fields.map(([slot,target])=>[slot,target.value||null])):null),{once:true});
      box.footer.append(button(ui('取消','Cancel'),()=>box.dialog.close('cancel')),
        button(ui('插入','Insert'),()=>box.dialog.close('insert'),'primary'));
      box.show();
    });
    return result;
  }
  async function insert(item,frame=read().frame,forExport=false){
    let current=read().current;
    const generation=read().generation;
    if(item.part.drawing){
      const review=modal('reviewDrawing','审阅外部绘制源码');
      const code=el('pre','',item.part.drawing.source);
      review.main.append(el('p','','仅在信任来源时运行。绘制将在隔离画面中执行，保存后源码写入工程。'),code);
      review.footer.append(button('取消',()=>review.dialog.close()),button(forExport?'信任并渲染':'信任并插入',()=>review.dialog.close('trust'),'primary'));
      await new Promise(ok=>{review.dialog.onclose=ok;review.show();});
      if(review.dialog.returnValue!=='trust')return false;
      const staged=await call({action:'drawing',doc:current,composition:scene.id,part:item.part});
      current={...current,manifest:staged.manifest};item={...item,part:staged.part};
      if(generation!==read().generation)throw Error('工程已变化');
    }
    const files=item.part.assets.map(k=>catalog.assets.get(k)??(/\.(woff2?|otf|ttf)$/i.test(k)?{kind:'font',path:k}:undefined));
    if(!files.every(Boolean))throw Error('找不到组件依赖素材');
    const bindingMap=await bindExternal(item.part,current);
    if(bindingMap===null)return false;
    if(generation!==read().generation||read().conflict)throw Error(ui('工程已变化，请重新插入','Project changed, insert again'));
    const live=current.manifest.compositions.find(s=>s.id===scene.id);
    const {doc,root}=importPart(current,live,frame,{...item,files,bindings:bindingMap});
    if(forExport)return {doc,root};
    change(doc);select([root],frame);catalog.showParts();
  }
  const mediaLabel=ui('导出图片或视频…','Export image or video…');
  async function media(item){
    try{
      pause();catalog.stop();
      if(item.part){
        const temp=await insert(item,0,true);
        if(!temp)return;
        const live=temp.doc.manifest.compositions.find(s=>s.id===scene.id);
        const graph=layerGraph(live,temp.doc.values);
        exportMedia({doc:temp.doc,graph,scene:live,ids:[temp.root],name:item.name});
      }else{
        const {current,bound,frame}=read();
        const ids=item.selection??item.rows.filter(n=>!n.audio).map(n=>n.id);
        const preferred=ids.find(id=>catalog.selection.includes(id));
        exportMedia({doc:current,graph:bound.graph,scene,ids,preferred,frame,name:item.name,instances:!item.selection});
      }
    }catch(err){error(err);}
  }
  const shareLabel=ui('分享到公共组件库','Share to public library');
  function submitPackage(result){
    submission(data=>request('/online-library',{action:'submit',data,version:read().version,revision:read().revision}),
      {name:result.file,size:result.size,contents:result.contents,read:async()=>result.bytes??(await call({action:'read',file:result.file})).bytes},ui(false,true));
  }
  let preparing=false;
  async function share(entries){
    if(preparing||document.getElementById('librarySubmission'))return;
    preparing=true;
    try{pause();catalog.stop();await write(entries,'share');}catch(err){error(err);}finally{preparing=false;}
  }
  async function write(entries,mode='export'){
    const {current}=read();
    let doc=current;
    const items=entries.map(t=>{
      const meta={name:t.name,category:t.category,dependencies:t.dependencies};
      if(t.effect)return {...meta,effect:independentEffect(t.effect)};
      if(t.part)return {...meta,part:t.part};
      if(t.path)return {name:t.name,path:t.path};
      const row=t.rows.find(n=>catalog.selection.includes(n.id))??t.rows[0];
      if(custom(row)&&!t.selection)return {name:t.name,instance:row.id};
      const part=createPart(scene,doc.values,t.selection??[row.id],t.name);
      doc={...doc,values:part.values};
      return {name:t.name,instance:part.id};
    });
    const payload={action:mode==='share'?'prepareShare':'export',items,name:items.length>1?'工程资源合集':items[0].name,
      composition:scene.id,...(items.some(t=>t.instance)?{doc}:{})};
    let result=await call({...payload,reviewAnchors:true});
    if(result.anchors){
      if(!confirm(ui('以下外部声音锚点会保存为槽，接收方须重新绑定或保持独立。继续？','These sound anchors will be exported as slots. Rebind or keep independent on insertion. Continue?')+'\n'+result.anchors.join('\n')))return;
      result=await call(payload);
    }
    if(result.fonts){
      if(!confirm('组件依赖以下字体，请确认有权随包分发后再继续。\n'+result.fonts.join('\n')))return;
      result=await call({...payload,includeFonts:true});
    }
    if(mode==='share')return submitPackage(result);
    const box=modal('resourceExport','导出成功','folder');
    const run=action=>box.safe(async()=>{
      await call({action,file:result.file});
      box.warn(action==='copy'?'已复制文件':'已定位文件');
    });
    box.main.append(el('strong','',result.file),el('p','',result.location),el('small','',Math.ceil(result.size/1024)+' KB'));
    const upload=button(ui('上传组件','Upload'),()=>submitPackage(result));
    box.footer.append(upload,button('显示文件',run('reveal')),button('复制文件',run('copy')),button('另存为…',box.safe(async()=>{
      const {bytes}=await call({action:'read',file:result.file});
      const link=el('a');
      link.download=result.file;link.href='data:application/octet-stream;base64,'+bytes;link.click();
    })),button('完成',()=>box.dialog.close(),'primary'));
    box.show();
    if(mode==='copy')await run('copy')();
  }
  const readBytes=file=>new Promise((resolve,reject)=>{
    const reader=new FileReader();
    reader.onload=()=>resolve(reader.result.split(',')[1]);
    reader.onerror=()=>reject(reader.error);reader.readAsDataURL(file);
  });
  function otherProject(done){
    const pick=input('','file');pick.webkitdirectory=true;
    pick.onchange=async()=>{
      try{
        const files=new Map([...pick.files].map(f=>[f.webkitRelativePath.split('/').slice(1).join('/'),f]));
        async function json(name){
          const file=files.get(name);
          if(!file||file.size>projectBytes)throw Error('请选择包含 '+name+' 的工程文件夹');
          return JSON.parse(await file.text());
        }
        const manifest=await json('vidbricks-project.json'),values=await json('vidbricks-refine.json');
        const rows=[...(manifest.resources?.portable??[])],skipped=[];
        for(const source of manifest.compositions){
          if(!source.layerVersion)continue;
          for(const n of layerGraph(source,values).all){
            if(n.removed)continue;
            if(custom(n)){
              try{rows.push({name:n.name,part:capturePart(source,{manifest,values},n.id)});}
              catch{skipped.push(n.name);}
            }
            for(const effect of n.effects??[])if(!rows.some(t=>JSON.stringify(t.effect)===JSON.stringify(effect)))rows.push({name:effect.name,effect});
          }
        }
        const modalBox=modal('resourceImport','从其他工程导入','folder');
        const checks=rows.map((t,i)=>{
          const check=input(false,'checkbox');
          modalBox.main.append(field('take'+i,(t.part?'组件':'效果')+' · '+t.name,check));
          return check;
        });
        if(skipped.length)modalBox.main.append(el('p','','以下组件需要在源工程中单独导出：'+skipped.join('、')));
        if(!rows.length)modalBox.main.append(el('p','','没有找到可直接复用的组件或效果，请先在原工程提取。'));
        modalBox.footer.append(button('导入选中',modalBox.safe(async()=>{
          if(!isMaster(read().choice))throw Error('请在母版中导入');
          const items=rows.filter((_,i)=>checks[i].checked);
          if(!items.length)throw Error('请先选择资源');
          let size=0;
          const media=[];
          for(const key of new Set(items.flatMap(t=>t.part?.assets??[]))){
            const file=files.get((manifest.publicDir??'public')+'/'+key);
            if(!file)throw Error('缺少依赖 '+key);
            if((size+=file.size)>46*1024*1024)throw Error('请分批导入');
            media.push({file:key,bytes:await readBytes(file)});
          }
          const result=await call({action:'projectImport',data:{items,media}});
          if(result.files.length)catalog.add(result.files);
          store(result.items);modalBox.dialog.close();done();
        }),'primary'));
        modalBox.show();
      }catch(e){error(e);}
    };
    pick.click();
  }
  async function importFiles(files,drop){
    for(const file of files){
      if(file.size>64*1024*1024)throw Error('单个资源包不能超过 64 MiB');
      const bytes=await readBytes(file);
      const rows=await call({action:'inspect',bytes});
      const box=modal('resourceImport',file.name,'folder');
      const checks=rows.map((row,i)=>{
        const exists=resources().some(t=>t.hash===row.hash);
        const status=exists?' · 已存在':resources().some(t=>t.name===row.name)?' · 同名，保留两份':' · 新增';
        const check=input(!exists,'checkbox');
        box.main.append(field('take'+i,({effect:'效果',component:'组件',asset:'素材'})[row.kind]+' · '+row.name+(row.drawing?'（含源码）':'')+' · v'+row.version+' · '+row.count+' 项依赖'+status,check));
        return check;
      });
      box.main.append(el('p','','必要依赖自动导入。相同内容复用，不同版本并存。保存工程后保留资源清单。'));
      box.footer.append(button('导入当前工程',box.safe(async()=>{
        if(!isMaster(read().choice))throw Error('请在母版中导入');
        const selected=checks.flatMap((c,i)=>c.checked?[i]:[]);
        if(!selected.length)throw Error('请选择资源');
        box.main.inert=box.footer.inert=true;
        try{
          const result=await call({action:'import',bytes,selected});
          if(result.files.length)catalog.add(result.files);
          store(result.items);box.dialog.close();
          if(drop&&result.items.length===1){
            const [item]=result.items;
            if(item.part)await insert(item,drop.frame);
            else if(item.effect&&drop.id)apply(item.effect,[drop.id]);
          }
        }finally{box.main.inert=box.footer.inert=false;}
      }),'primary'));
      await new Promise(resolve=>{box.dialog.addEventListener('close',resolve,{once:true});box.show();});
    }
  }
  const packages=files=>[...files].filter(f=>/\.vb(component|effect|pack)$/i.test(f.name));
  function dropTarget(e){
    const path=e.composedPath();
    const id=path.find(n=>n.dataset?.hit)?.dataset.hit??path.find(n=>n.matches?.('.row[data-id]'))?.dataset.id;
    const timeline=path.some(n=>n.id==='timeline');
    if(timeline||path.some(n=>n.id==='surface')||id)return {id,frame:timeline?controls.frameAt(e.clientX):read().frame,timeline};
  }
  for(const event of ['drop','paste'])window.addEventListener(event,e=>{
    const files=packages((e.dataTransfer??e.clipboardData).files);
    if(!files.length)return;
    e.preventDefault();e.stopImmediatePropagation();
    const target=event==='drop'?dropTarget(e):null;
    void importFiles(files,target).then(()=>{if(!target)open();}).catch(error);
  },true);
  function picker(done,folder=false){
    const pick=input('','file');pick.multiple=true;pick.accept='.vbcomponent,.vbeffect,.vbpack';
    if(folder)pick.webkitdirectory=true;
    pick.onchange=async()=>{
      try{
        const files=packages(pick.files);
        if(!files.length)throw Error('没有找到资源包');
        await importFiles(files);done();
      }catch(e){error(e);}
    };
    pick.click();
  }
  const selected=()=>read().bound.graph.nodes.get(catalog.selection[0]);
  function editInstance(layer,index,value){
    change(batchEffects(read().current,scene.id,[{layer,index}],{mode:'edit',value}));
  }
  function inspect(f,save,original,compare=false){
    const generation=read().generation;
    f=structuredClone(f);
    const box=modal('resourceEffect','效果参数 · '+f.name);
    const preview=el('div','fxPreview');
    const samples=[original,f].filter(Boolean).map(t=>{
      const node=el('div','fxSample','V');
      preview.append(node);return {t,node};
    });
    let start=performance.now(),tick,reference,playing=true,elapsed=0;
    const target=compare&&selected(),scrub=input(0,'range',0,1,.001);
    let currentFrame=-1;
    if(target){
      const mount=el('div'),view=el('div');
      const scale=Math.min(186/scene.width,194/scene.height);
      Object.assign(view.style,{width:scene.width*scale+'px',height:scene.height*scale+'px',overflow:'hidden'});
      Object.assign(mount.style,{position:'relative',width:scene.width+'px',height:scene.height+'px',transform:'scale('+scale+')',transformOrigin:'top left'});
      view.append(mount);preview.prepend(view);
      reference=drawingPreview(mount,async manifest=>(await request('/drawing',{manifest,resourcePreview:true,version:read().version,revision:read().revision})).script);
    }
    function paint(now){
      const period=Math.max(...samples.map(({t})=>t.duration+Math.max(0,t.delay)))+.35;
      if(playing){elapsed=((now-start)/1000)%period;scrub.value=elapsed/period;}
      if(reference){
        const at=Math.min(target.cutOut-1,target.cutIn+Math.round(elapsed*scene.fps));
        if(at!==currentFrame){
          currentFrame=at;
          const {width,height,fps}=scene;
          reference.paint({visuals:read().bound.frame(at,{},[target.id]).visuals,...read().current,id:scene.id,at,solo:[target.id],playing,
            settings:{width,height,fps,timeoutMs:10000}}).catch(box.warn);
        }
      }
      for(const {node,t} of samples){
        const v=sampleEffects([t],elapsed,76,76);
        Object.assign(node.style,{transform:v.transform,filter:v.filter,opacity:v.opacity});
        node.querySelectorAll('i').forEach(n=>n.remove());
        for(const style of v.overlays){const i=el('i');Object.assign(i.style,{position:'absolute',...style});node.append(i);}
      }
      tick=requestAnimationFrame(paint);
    }
    box.dialog.onclose=()=>{cancelAnimationFrame(tick);reference?.close();};
    const toggle=button('暂停',()=>{
      playing=!playing;toggle.textContent=playing?'暂停':'播放';start=performance.now()-elapsed*1000;
    });
    scrub.oninput=()=>{
      if(playing)toggle.click();
      elapsed=Number(scrub.value)*(Math.max(...samples.map(({t})=>t.duration+Math.max(0,t.delay)))+.35);
    };
    box.main.append(preview,el('small','',target?'左侧为原工程选区，右侧为独立效果样例':original?'左侧为原参数，右侧为当前参数':'预览对象 · 76 × 76'),scrub,toggle);
    const fields=[['name','名称','text'],['duration','时长（秒）','number',.001,86400,.001],['delay','延迟（秒）','number',-86400,86400,.001],
      ['strength','强度','range',0,10,.01],['loop','循环','checkbox']];
    if(f.program||['bounce','program'].includes(f.type))fields.push(['squash','挤压','range',0,1,.01]);
    if(f.program||['bounce','shake','glow','glow-detail','program'].includes(f.type))fields.push(['cycles','振荡次数','number',1,30,1]);
    if(f.program||['shine','glow','glow-detail','steam','burst','stars','program'].includes(f.type))fields.push(['color','颜色','color']);
    if(f.type==='burst')fields.push(['seed','随机种子','number',0,1e9,1]);
    if(f.type==='burst'||f.type==='steam')fields.push(['count','粒子数','number',1,f.type==='steam'?128:500,1]);
    const controls=new Map();
    for(const [key,label,type,...bounds] of fields){
      const control=input(f[key],type,...bounds),row=field(key,label,control);
      const output=el('output','',f[key]);
      if(type==='number'){control.required=true;if(!['count','seed'].includes(key))control.step='any';}
      if(key!=='name'){
        controls.set(key,row);
        row.hidden=!supportsField(f,key);
      }
      if(f.shared?.[key])row.append(el('small','','共享 · 修改将同步'));
      if(type==='range')row.append(output);
      control.oninput=()=>{
        const value=type==='checkbox'?control.checked:['range','number'].includes(type)?control.valueAsNumber:control.value;
        if(!control.validity.valid||value!==value)return;
        f[key]=value;output.textContent=value;start=performance.now();
      };
      box.main.append(row);
    }
    const code=el('details'),editor=el('textarea');
    editor.value=JSON.stringify(f.program??f,null,2);editor.readOnly=!f.program;
    code.append(el('summary','','效果源码与参数'),editor);
    if(f.program)code.append(button('更新预览',box.safe(()=>{
      const next=checkEffect({...f,program:JSON.parse(editor.value)});
      f.program=next.program;
      for(const [key,row] of controls)row.hidden=!supportsField(f,key);
      box.warn('');
    })));
    box.main.append(code);
    const done=fn=>box.safe(()=>{
      if(read().generation!==generation)throw Error('工程已变化，请重新打开效果参数');
      for(const n of box.main.querySelectorAll('input[type=number]'))if(!n.reportValidity())return;
      fn(checkEffect(f));box.dialog.close();
    });
    if(f.type==='keys'){
      box.main.append(el('small','','动作 v'+(f.version??'1.0.0')+' · 时长控制速度，强度控制位移、缩放与透明度变化。'+(f.samples?'已核对 3 个基准采样。':'')));
      box.footer.append(button('另存动作版本',done(v=>{
        const effect=actionVersion(v);
        store([{name:effect.name+' v'+effect.version,effect,hash:crypto.randomUUID()}]);
      })));
    }
    box.footer.append(button('导出',done(v=>void write([{name:v.name,effect:v}]).catch(error))),
      button('另存预设',done(v=>store([{name:v.name,effect:{...v,id:crypto.randomUUID()},hash:crypto.randomUUID()}]))),
      button(save?'确定':'应用',done(save??(v=>apply(v))),'primary'));
    box.show();paint(start);
  }
  async function inspectLogic(item,save){
    const generation=read().generation;
    async function verify(part){
      const result=await call({action:'verifyModule',part});
      if(!result.verified||read().generation!==generation)throw Error('工程已变化，请重新预览模块');
    }
    await verify(item.part);
    const part=item.part,box=modal('logicPreview',item.name+' · v'+part.version);
    const runs=previewModule(part);
    const canvas=el('canvas'),scale=Math.min(360/part.width,200/part.height);
    canvas.width=Math.max(1,Math.round(part.width*scale));canvas.height=Math.max(1,Math.round(part.height*scale));
    const ctx=canvas.getContext('2d'),scrub=input(runs[0].frames[0][0]?.f??0,'range',0,part.logic.duration-1,1);
    const frame=el('output');
    function paint(){
      const f=scrub.valueAsNumber;
      frame.textContent='第 '+f+' 帧 · 逻辑位置';
      ctx.fillStyle='#182037';ctx.fillRect(0,0,canvas.width,canvas.height);
      for(const [i,run] of runs.entries()){
        const s=part.logic.playback.segments[i];
        for(const row of run.frames[f-s.from]??[]){
          ctx.fillStyle='#83e5c6';ctx.beginPath();
          ctx.arc(row.position[0]*scale,row.position[1]*scale,3,0,Math.PI*2);ctx.fill();
        }
      }
    }
    scrub.oninput=paint;paint();
    box.main.append(canvas,scrub,frame,el('p','',part.logic.cases.length+' 个事件已核对 · '+part.assets.length+' 项素材依赖'));
    const controls=part.logic.parameters.map(p=>{
      const n=input(p.value,'number');n.step='any';
      box.main.append(field(p.key,p.description,n));return n;
    });
    const version=input(part.version.replace(/\d+$/,n=>String(Number(n)+1)));
    const values=()=>controls.map(n=>n.valueAsNumber);
    const diff=el('pre','moduleChanges');
    const show=cases=>cases.map(([id,frame,...ids])=>id+' @ '+frame+' · '+ids.join('、')).join('\n')||'无事件';
    const compare=()=>{
      try{
        const {expected,actual,edits}=moduleChanges(part,values());
        diff.textContent=[...edits.map(e=>e.key+'  '+e.before+' → '+e.after),
          '上一版基准',show(expected),'当前回放',show(actual)].join('\n');
      }catch(error){diff.textContent=error.message;}
    };
    for(const control of controls)control.onchange=compare;
    compare();
    const expected=part.logic.cases.map(([id,at])=>{
      const n=input(at,'number',0,part.logic.duration-1,1);
      box.main.append(field('expected-'+id,id+' 预期帧',n));
      return n;
    });
    box.main.append(diff,field('version','另存版本',version));
    const create=button('另存版本',box.safe(async()=>{
      const cases=part.logic.cases.map(([id,,...sources],i)=>[id,expected[i].valueAsNumber,...sources]);
      const next=versionModule(part,values(),version.value,cases);
      create.disabled=true;
      try{await verify(next);}finally{create.disabled=false;}
      if(!box.dialog.open)return;
      save({...item,name:item.name+' v'+next.version,part:next,hash:crypto.randomUUID()});
      box.dialog.close();
    }));
    box.footer.append(create,button('完成',()=>box.dialog.close(),'primary'));
    box.show();
  }
  function open(){
    pause();
    const box=modal('resourceHub','工程资源 · 组件与效果','folder');
    const search=input('','search'),list=el('div','publicList'),stack=el('div','publicList'),tools=el('div','resourceTools');
    search.placeholder='搜索工程组件、效果和预设';
    const picked=new Set(),interval=input(0,'number',0,60,.01);
    const act=fn=>box.safe(async()=>{await fn();render();});
    const btn=(label,fn)=>button(label,act(fn));
    const exportPicked=async separate=>{
      if(!picked.size)throw Error('请先勾选要导出的资源');
      if(separate)for(const t of picked)await write([t]);
      else await write([...picked]);
    };
    const save=f=>{store([{name:f.name,effect:f,hash:crypto.randomUUID()}]);render();};
    const edit=(i,fn)=>{
      const id=selected().id;
      change(patchStack(read().current,scene.id,[id],items=>{fn(items,i);return items;}));render();
    };
    function render(){
      const target=selected();
      stack.replaceChildren(el('strong','',target?'当前图层 · '+target.name+'  （已选 '+catalog.selection.length+'）':'先选择图层，再应用效果'));
      for(const [i,f] of (target?.effects??[]).entries()){
        const row=el('div'),enabled=input(!f.disabled,'checkbox');
        enabled.onchange=act(()=>edit(i,a=>a[i].disabled=!enabled.checked));
        row.append(enabled,el('strong','',f.name),btn('参数',()=>inspect(f,v=>{editInstance(target.id,i,v);render();},f)),
          btn('↑',()=>{if(i)edit(i,a=>a.splice(i-1,0,...a.splice(i,1)));}),
          btn('↓',()=>edit(i,a=>a.splice(i+1,0,...a.splice(i,1)))),
          btn('提取',()=>save(f)),btn('移除',()=>edit(i,a=>a.splice(i,1))));
        stack.append(row);
      }
      list.replaceChildren();
      const projectParts=[...catalog.components.values()].filter(t=>custom(t.rows[0])).map(t=>({...t,live:true,hash:t.key}));
      const rows=[...resources(),...projectParts,...templates.map(effect=>({effect,name:effect.name,builtin:true}))];
      for(const item of rows){
        if(!item.name.toLowerCase().includes(search.value.trim().toLowerCase()))continue;
        const {effect:f}=item,row=el('div'),check=input([...picked].some(t=>t.hash===item.hash&&t.name===item.name),'checkbox');
        check.onchange=()=>{if(check.checked)picked.add(item);else for(const t of picked)if(t.hash===item.hash&&t.name===item.name)picked.delete(t);};
        row.append(check,el('strong','',item.name),el('small','',item.builtin?'模板':f?'效果':item.part?.logic?'逻辑 v'+item.part.version:'组件'));
        if(f)row.append(btn('预览',()=>inspect(f,item.builtin?save:v=>apply(v))),btn('应用',()=>apply(f,catalog.selection,Number(interval.value))));
        else if(item.part?.logic)row.append(btn('预览与测试',()=>inspectLogic(item,t=>{store([t]);render();})),
          btn('插入规则',async()=>{if(await insert(item,0)!==false)box.dialog.close();}));
        else if(item.live)row.append(btn('定位',()=>{box.dialog.close();select([item.rows[0].id],item.rows[0].cutIn);}));
        else row.append(btn('插入',async()=>{if(await insert(item)!==false)box.dialog.close();}));
        if(!f)row.append(btn(ui('图片 / 视频','Image / video'),()=>{box.dialog.close();return media(item);}));
        row.append(btn('导出',()=>write([item])),btn('复制',()=>write([item],'copy')));
        if(!item.builtin&&!item.live)row.append(btn('移除',()=>{
          if(confirm('从工程资源列表移除？已应用的实例保留。')){picked.clear();update(a=>a.splice(a.findIndex(t=>t.hash===item.hash),1));}
        }));
        if(f){
          row.draggable=true;
          row.ondragstart=e=>{drag=f;e.dataTransfer.setData('application/x-vb-effect',f.id);setTimeout(()=>box.dialog.close(),0);};
        }
        list.append(row);
      }
    }
    tools.append(button('导入资源包',()=>picker(render),'primary'),button('批量导入目录',()=>picker(render,true)),button('从其他工程导入',()=>otherProject(render)),
      btn('导出选中',()=>exportPicked(false)),btn('分别导出',()=>exportPicked(true)),
      btn('迁移旧资源',legacy));
    const ops=el('div','resourceTools');
    const live=read().current.manifest.compositions.find(s=>s.id===scene.id);
    if(live?.playback){
      const source=dropdown([['current',ui('当前精修','Current edits')],['source',ui('原始定义','Source layers')]],'current');
      ops.append(field('moduleSource',ui('提取内容','Extract from'),source));
      const saveRule=level=>{
        const name=level==='all'?'完整玩法':'第 '+level+' 关逻辑';
        store([{name,category:'gameplay',hash:crypto.randomUUID(),part:extractModule(live,level,{values:read().current.values,mode:source.value})}]);
      };
      ops.append(btn('提取当前关卡',()=>{
        const segments=live.playback.segments.filter(s=>s.from<=read().frame&&s.to>read().frame);
        if(new Set(segments.map(s=>s.level)).size!==1)throw Error('请将播放头移到唯一关卡内');
        saveRule(segments[0].level);
      }),btn('提取完整玩法',()=>saveRule('all')));
    }
    ops.append(btn('共享参数与批量替换',()=>effectBatch({read,scene,change,selection:catalog.selection,refresh:render})),btn('提取关键帧',()=>inspect(extractKeys(selected()?.keys,scene.fps,selected()?.name+' · 关键帧'),save,null,true)),
      btn(ui('AI 提取','Extract with agent'),()=>{
        const node=selected();
        if(!node||node.audio)throw Error(ui('请选中一个画面图层','Select a visual layer'));
        const {current,generation,frame}=read();
        const dialog=modal('agentExtract',ui('提取效果','Extract effect')+' · '+node.name);
        const api=aiService(read),model=modelPicker(api,dialog.warn),brief=el('textarea');
        api.questionHost=dialog.dialog;
        const controller=new AbortController();
        dialog.dialog.addEventListener('close',()=>controller.abort(),{once:true});
        brief.rows=3;
        brief.placeholder=ui('例如，提取弹性动画，保留节奏和挤压幅度','For example, preserve the timing and squash of this bounce.');
        dialog.main.append(field('model',ui('模型','Model'),model),field('prompt',ui('提取要求','Request'),brief),
          el('small','',ui('将选中图层和相关绘制代码交给你选择的 Agent。提取后可预览效果。','Share this layer and its drawing code with your agent. Preview the effect before saving.')));
        const start=button(ui('提取','Extract'),dialog.safe(async()=>{
          if(!brief.value.trim())throw Error(ui('请填写提取要求','Enter a request'));
          if(read().generation!==generation)throw Error(ui('工程已变化，请重新选择图层','Project changed. Select the layer again.'));
          start.disabled=brief.disabled=model.disabled=model.connection.inert=true;
          dialog.warn(ui('正在提取…','Extracting…'));
          try{
            const ids=[node.id];
            const f=await api({action:'extractEffect',doc:current,id:scene.id,target:node.id,frame,selection:ids,
              scope:{kind:'selection',ids},model:model.value,prompt:brief.value},controller.signal);
            if(controller.signal.aborted)return;
            if(read().generation!==generation)throw Error(ui('工程已变化，请重新提取','Project changed. Extract again.'));
            dialog.dialog.close();
            inspect(f,save,null,true);
          }finally{start.disabled=brief.disabled=model.disabled=model.connection.inert=false;}
        }),'primary');
        dialog.footer.append(start);
        dialog.show();
      }),btn('导出选区为组件',()=>{
        if(!selected())throw Error('请先选择图层');
        return write([{name:selected().name,rows:[selected()],selection:catalog.selection}]);
      }));
    search.oninput=render;
    box.main.append(tools,stack,ops,field('interval','批量应用间隔（秒）',interval),search,list);
    box.footer.append(button('完成',()=>box.dialog.close(),'primary'));
    render();box.show();
  }
  let drag;
  window.addEventListener('dragover',e=>{if(drag)e.preventDefault();},true);
  window.addEventListener('dragend',()=>drag=null,true);
  window.addEventListener('drop',e=>{
    if(!drag)return;
    e.stopImmediatePropagation();e.preventDefault();
    const drop=dropTarget(e);
    try{
      if(drag.part&&drop)void insert(drag,drop.frame).catch(error);
      else if(drop?.id){
        const delay=drop.timeline?(drop.frame-read().bound.graph.nodes.get(drop.id).cutIn)/scene.fps:drag.delay;
        apply({...drag,delay},[drop.id]);
      }else throw Error('请拖到目标图层');
    }catch(err){error(err);}finally{drag=null;}
  },true);
  function cards(box,query,kind){
    const entries=resources().filter(t=>t[kind]);
    if(kind==='effect')entries.push(...templates.map(effect=>({effect,name:effect.name,builtin:true})));
    for(const item of entries){
      if(!item.name.toLowerCase().includes(query.trim().toLowerCase()))continue;
      const card=button('',()=>{
        if(item.part)void insert(item).catch(error);
        else inspect(item.effect);
      });
      card.dataset.portable=kind;
      const thumb=el('span','thumb');
      if(item.effect){
        const tile=el('span','fxDot',({glow:'✦',burst:'✳',shine:'◩',bounce:'↕',pulse:'◎',shake:'↔',keys:'◇'})[item.effect.type]??'ƒ');
        tile.dataset.type=item.effect.type;
        const label=tile.textContent;
        thumb.append(tile);
        let request;
        card.onpointerenter=()=>{
          const start=performance.now();
          function frame(now){
            if(!card.isConnected)return;
            const f=item.effect,sample=sampleEffects([f],((now-start)/1000)%(f.duration+.25),32,32);
            Object.assign(tile.style,{transform:sample.transform,filter:sample.filter,opacity:sample.opacity});
            tile.querySelectorAll('i').forEach(n=>n.remove());
            for(const style of sample.overlays){const i=el('i');Object.assign(i.style,{position:'absolute',...style});tile.append(i);}
            request=requestAnimationFrame(frame);
          }
          frame(start);
        };
        card.onpointerleave=()=>{cancelAnimationFrame(request);tile.removeAttribute('style');tile.textContent=label;};
        card.draggable=true;card.ondragstart=e=>{drag=item.effect;e.dataTransfer.setData('application/x-vb-effect',drag.id);};
      }else{
        card.draggable=true;card.ondragstart=e=>{drag=item;e.dataTransfer.setData('application/x-vb-part',item.hash);};
        const first=item.part.assets.find(k=>catalog.assets.get(k)?.kind==='image');
        if(first){const img=el('img');img.src='/assets/'+first.split('/').map(encodeURIComponent).join('/');thumb.append(img);}
        else thumb.textContent='◇ '+item.part.layers.length+' 层';
      }
      card.append(thumb,el('span','cardName',item.name));
      card.title=ui('单击'+(item.part?'插入组件':'预览和应用')+'，右键分享或导出',
        (item.part?'Click to insert':'Click to preview and apply')+' · Right-click to share or export');
      card.oncontextmenu=e=>{e.preventDefault();e.stopPropagation();catalog.portableMenu(e.clientX,e.clientY,item);};
      box.append(card);
    }
  }
  function inspector(row,box){
    const modify=fn=>{
      try{change(patchStack(read().current,scene.id,[row.id],items=>{fn(items);return items;}));}
      catch(err){error(err);}
    };
    for(const [index,f] of (row.effects??[]).entries()){
      const line=el('div'),enabled=input(!f.disabled,'checkbox');
      line.style.cssText='display:flex;gap:6px;align-items:center;margin:6px 0';
      enabled.onchange=()=>modify(items=>items[index].disabled=!enabled.checked);
      const edit=button(f.name,()=>inspect(f,v=>editInstance(row.id,index,v),f));
      edit.style.cssText='flex:1;overflow:hidden;text-overflow:ellipsis';
      line.append(enabled,edit,button('↑',()=>modify(items=>{if(index)items.splice(index-1,0,...items.splice(index,1));})),
        button('×',()=>modify(items=>items.splice(index,1))));
      box.append(line);
      if(['burst','stars'].includes(f.type)&&(f.keepMerged||row.keepMerged))
        box.append(el('small','',ui('已设置保持合层，不能单独拆出成员','Kept merged. Individual extraction unavailable.')));
      if(['burst','stars'].includes(f.type)&&!f.keepMerged&&!row.keepMerged){
        const members=el('details');
        members.dataset.controls='members';
        members.append(el('summary','',ui('独立成员','Members')),
          el('small','',ui('拆出前建立保护点，保留其余成员顺序','A protection point is created before extraction. Other members retain their order.')));
        box.append(members);
        const choices=stars(f).filter(s=>!f.members?.some(m=>m.source===s.key));
        if(choices.length){
          const key=dropdown(choices.map(s=>s.key));
          const dx=input(0,'number',-8192,8192,1),dy=input(0,'number',-8192,8192,1);
          const split=button(ui('拆出成员','Separate star'),async()=>{
            try{
              split.disabled=true;
              const state=read();
              const offset={x:dx.valueAsNumber,y:dy.valueAsNumber,from:0,to:86400};
              const next=patchStack(state.current,scene.id,[row.id],items=>{
                items[index]=refineStar(items[index],key.value,row,offset,state.bound.graph.ancestors(row));
                return items;
              });
              await request('/ai',{action:'checkpoint',protect:true,version:state.version,revision:state.revision,
                id:scene.id,doc:state.master,manual:state.manual});
              if(read().generation!==state.generation||read().conflict||read().busy)throw Error(ui('草稿已变化，请重新选择','Draft changed. Select again.'));
              change(next);
            }catch(err){error(err);}finally{split.disabled=false;}
          });
          members.append(field('star',ui('装饰成员','Star'),key),field('splitX','X (px)',dx),field('splitY','Y (px)',dy),split);
        }
        for(const m of f.members??[]){
          const item=el('details');
          item.append(el('summary','',m.id));
          const x=input(m.x,'number',-8192,8192,1),y=input(m.y,'number',-8192,8192,1);
          const from=input(Math.round(m.from*scene.fps),'number',0,undefined,1);
          const to=input(Math.min(row.cutOut-row.cutIn,Math.round(m.to*scene.fps)),'number',1,row.cutOut-row.cutIn,1);
          item.append(field('starX','X (px)',x),field('starY','Y (px)',y),
            field('starFrom',ui('层内起帧','Local start'),from),field('starTo',ui('层内出帧','Local end'),to),
            button(ui('应用偏移','Apply offset'),()=>modify(items=>{
              if(![x,y,from,to].every(n=>n.reportValidity()))throw Error('请核对数值范围');
              items[index]=refineStar(items[index],m.source,row,{x:x.valueAsNumber,y:y.valueAsNumber,
                from:from.valueAsNumber/scene.fps,to:to.valueAsNumber/scene.fps},read().bound.graph.ancestors(row));
            })));
          members.append(item);
        }
      }
      const spec=parameter(f);
      if(spec){
        const time=()=>read().frame/scene.fps-row.cutIn/scene.fps;
        const name=ui(...spec.label);
        const value=input(+detailValue(f,time()).toFixed(3),'number',spec.min,spec.max,'any');
        const update=(v,t)=>modify(items=>items[index]=setDetail(items[index],v,t));
        const atKey=()=>update(value.valueAsNumber,time());
        const keyed=!!f.detail?.keys.length;
        const apply=button(keyed?ui('更新关键帧','Set key'):ui('应用','Apply'),()=>keyed?atKey():update(value.valueAsNumber));
        const keys=button(ui('添加关键帧','Add key'),atKey);
        const reset=button(ui('重置','Reset'),()=>update(null));
        box.append(field(spec.key,name+' (%)',value),el('small','',ui('原曲线 100% · 仅此实例','Original 100% · instance only')),apply,...(keyed?[]:[keys]),reset);
        if(keyed){
          const curve=el('details');
          curve.append(el('summary','',ui('参数曲线','Parameter keys')));
          for(const key of f.detail.keys){
            const frame=Math.round(key.at*scene.fps)+row.cutIn;
            curve.append(button(frame+'f · '+key.value+'%',()=>select([row.id],frame)));
          }
          box.append(curve);
        }
      }
    }
    box.append(button('＋ 添加或提取效果',open));
  }
  function extract(){
    try{
      const row=selected();
      if(!row)throw Error('请先选中带关键帧的图层');
      inspect(extractKeys(row.keys,scene.fps,row.name+' · 关键帧'),f=>store([{name:f.name,effect:f,hash:crypto.randomUUID()}]),null,true);
    }catch(err){error(err);}
  }
  return {media,mediaLabel,record,recentItems,open,cards,inspector,extract,share,shareLabel,write:(entries,copy)=>write(entries,copy?'copy':'export').catch(error)};
}
