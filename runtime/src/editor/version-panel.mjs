import {button,dropdown,el,field,input} from './forms.mjs';
import {icon} from './icons.mjs';
import {ui} from '../../../src/language.mjs';

// Locate differences in the rendered previews independently of the edit list.
async function frameSummary(pair,data){
  const images=[...pair.querySelectorAll('img')];
  if(images.length!==2)return ui('缺少一侧画面，无法比较这一帧。','Both previews are needed to compare this frame.');
  if(data.identical)return ui('这一帧的画面相同。','This frame looks identical.');
  const [a,b]=images;
  await Promise.all(images.map(image=>image.decode()));
  if(a.naturalWidth!==b.naturalWidth||a.naturalHeight!==b.naturalHeight)
    return ui('画面尺寸不同。','The frame dimensions differ.');
  const canvas=el('canvas'),scale=Math.min(1,640/Math.max(a.naturalWidth,a.naturalHeight));
  const w=canvas.width=Math.max(1,Math.round(a.naturalWidth*scale));
  const h=canvas.height=Math.max(1,Math.round(a.naturalHeight*scale));
  const ctx=canvas.getContext('2d',{willReadFrequently:true});
  const pixels=image=>{
    ctx.clearRect(0,0,w,h);ctx.drawImage(image,0,0,w,h);
    return new Uint32Array(ctx.getImageData(0,0,w,h).data.buffer);
  };
  const left=pixels(a),right=pixels(b);
  let x0=w,y0=h,x1=-1,y1=-1;
  for(let i=0;i<left.length;i++){
    if(left[i]===right[i])continue;
    const x=i%w,y=Math.floor(i/w);
    x0=Math.min(x,x0);x1=Math.max(x,x1);y0=Math.min(y,y0);y1=Math.max(y,y1);
  }
  if(x1<0)return ui('预览中未看出明显差异。','No clear difference at preview scale.');
  const band=(lo,hi,size)=>hi-lo>size*.5?-1:Math.min(2,Math.floor((lo+hi)*1.5/size));
  const x=band(x0,x1,w),y=band(y0,y1,h);
  if(x<0||y<0)return ui('这一帧有多处或大范围变化。','Changes span a wide area of this frame.');
  const region=ui(['左上方','上方','右上方','左侧','中央','右侧','左下方','下方','右下方'],
    ['top left','top','top right','left','center','right','bottom left','bottom','bottom right'])[y*3+x];
  return ui('这一帧的变化集中在画面'+region+'。','This frame changed near the '+region+'.');
}

function editText({name,type,from,to,kind}){
  const quote=value=>ui('「'+value+'」','“'+value+'”');
  const layer=name?quote(name):ui('未命名图层','Unnamed layer');
  const media=({image:ui('图片','image'),video:ui('视频','video'),audio:ui('音频','audio')})[kind]??ui('素材','media');
  if(type==='asset'&&from&&to&&from!==to)
    return ui(layer+'的'+media+'从'+quote(from)+'换成了'+quote(to),layer+' '+media+' changed from '+quote(from)+' to '+quote(to));
  if(type==='name'&&from&&to)return ui('图层'+quote(from)+'改名为'+quote(to),'Renamed '+quote(from)+' to '+quote(to));
  if(type==='text'&&typeof from==='string'&&typeof to==='string')
    return ui(layer+'的文字从'+quote(from)+'改为'+quote(to),layer+' text changed from '+quote(from)+' to '+quote(to));
  const action={
    added:ui('新增图层','Layer added'),removed:ui('移除图层','Layer removed'),
    asset:ui(media+'已更新',media+' updated'),hidden:to?ui('已隐藏','Hidden'):ui('取消隐藏','Unhidden'),
    color:ui('颜色已调整','Color changed'),position:ui('位置已调整','Position changed'),
    size:ui('大小已调整','Size changed'),animation:ui('动画已调整','Animation changed'),
    range:ui('出场时间已调整','Timing changed'),typography:ui('文字样式已调整','Text style changed'),
    text:ui('文字已更新','Text changed'),name:ui('图层名称已更新','Layer renamed')
  }[type];
  return layer+' '+action;
}

export async function versionPanel({api,read,snapshots,right,run,safe,signal,onList,viewer}){
  const panel=el('section','versionPanel');
  right.append(panel);
  const request=data=>api(data,signal);
  const names={save:ui('保存','Saved'),named:ui('命名版本','Named'),protect:ui('修改前备份','Protected'),
    restore:ui('恢复','Restored'),legacy:ui('仅文档','Document only')};
  const filter=dropdown([['all',ui('所有来源','All sources')],['pinned',ui('已固定','Pinned')],...Object.entries(names)]);
  const title=input();
  title.placeholder=ui('版本名称','Version name');
  title.maxLength=120;
  title.ariaLabel=title.placeholder;
  title.onkeydown=e=>{if(!e.isComposing&&e.key==='Enter')create.click();};
  const heading=el('h3','',ui('版本历史','Version history')),count=el('span');
  heading.append(count);
  const list=el('div','versionRows'),output=el('div','versionComparison');
  const a=dropdown([]),b=dropdown([]);
  const date=n=>new Date(n.date).toLocaleString(document.documentElement.lang);
  const label=n=>(n.pinned?'★ ':'')+n.name+' · '+date(n);
  const controls=(...nodes)=>{const row=el('div','versionControls');row.append(...nodes);return row;};
  let sequence=0,items=[];
  async function load(data={action:'versions'}){
    const ticket=++sequence;
    const result=await request(data);
    if(!panel.isConnected||ticket!==sequence)return;
    items=result.items;
    resume.hidden=!result.pending;
    for(const node of optional)node.hidden=!items.length;
    title.placeholder=items.length?ui('版本名称','Version name'):ui('为第一个版本命名','Name your first version');
    for(const [select,index] of [[snapshots,0],[a,1],[b,0]]){
      const previous=select.value;
      select.replaceChildren();
      for(const item of items){
        const option=new Option(label(item),item.id);
        if(select===snapshots&&item.status==='incomplete')option.disabled=true;
        select.add(option);
      }
      select.selectedIndex=Math.min(index,items.length-1);
      if(select!==snapshots&&data.action==='editVersion'&&items.some(n=>n.id===previous))select.value=previous;
    }
    more.hidden=items.length<2;
    compare.disabled=a.value===b.value;
    output.replaceChildren();
    count.textContent=String(items.length);
    viewer?.clear();
    onList?.(items);
    render();
  }
  function render(){
    list.replaceChildren();
    const shown=items.filter(n=>filter.value==='all'||(filter.value==='pinned'?n.pinned:n.source===filter.value));
    if(!shown.length)list.append(el('small','',ui('没有符合条件的版本','No matching versions')),
      button(ui('显示全部','Show all'),()=>{filter.value='all';render();filter.focus();}));
    for(const item of shown){
      const card=el('article');
      card.dataset.point=item.id;
      const show=button((item.pinned?'★ ':'')+item.name,()=>{snapshots.value=item.id;run.click();});
      show.title=label(item);
      show.disabled=item.status==='incomplete';
      const status=names[item.source]+(item.status==='incomplete'?ui(' · 缺少依赖',' · Incomplete'):
        item.status==='complete'?ui(' · 完整',' · Complete'):ui(' · 不含素材',' · No assets'));
      const meta=el('small','versionMeta',status);
      meta.append(el('time','',date(item)));
      show.className='versionName';
      const draft=button(ui('与当前稿比较','Compare with draft'),()=>show.click());
      draft.disabled=show.disabled;
      const row=controls(show,draft);card.append(row,meta);
      const manage=el('details');
      manage.append(el('summary','',ui('管理版本','Manage version')));
      const actions=controls();
      manage.append(actions,el('p','pinHelp',item.pinned?
        ui('已固定，可在「已固定」中找到。取消固定后才能删除。','Pinned. Find it in Pinned. Unpin before deleting.'):
        ui('固定后可在「已固定」中快速找到，也能防止误删。','Pin to find it in Pinned and prevent accidental deletion.')));
      if(item.source!=='legacy'){
        const edit=patch=>load({action:'editVersion',point:item.id,patch});
        const rename=button(ui('重命名','Rename'),()=>{
          const name=input(item.name);name.maxLength=120;
          name.ariaLabel=ui('版本名称','Version name');
          const cancel=button(ui('取消','Cancel'),()=>{row.replaceChildren(show,draft);rename.focus();});
          row.replaceChildren(name,button(ui('确定','OK'),safe(()=>edit({name:name.value.trim()}))),cancel);
          name.focus();name.select();
          name.onkeydown=e=>{
            if(e.isComposing)return;
            if(e.key==='Enter')row.querySelector('button').click();
            if(e.key==='Escape'){e.preventDefault();cancel.click();}
          };
        });
        card.append(manage);
        if(!item.pinned)actions.append(button(ui('删除版本','Delete version'),safe(async()=>{
          const info=await request({action:'versionUsage',point:item.id});
          const bytes=n=>n.toLocaleString()+' B';
          if(!panel.isConnected||!confirm(item.name+'\n'+ui('历史文件占用 ','History files ')+bytes(info.total)+
            '\n'+ui('多版共享 ','Shared ')+bytes(info.shared)+'\n'+ui('预计可回收 ','Reclaimable ')+bytes(info.reclaim)+
            '\n'+ui('永久清理这一个版本？','Permanently remove this version?')))return;
          await load({action:'cleanupVersion',point:item.id,token:info.token});
        })));
        if(!item.pinned)actions.firstChild.className='versionRemove';
        actions.append(rename,button(item.pinned?ui('取消固定','Unpin'):ui('固定版本','Pin version'),safe(()=>edit({pinned:!item.pinned}))));
      }
      list.append(card);
    }
  }
  const create=button(ui('保存版本','Save version'),safe(async()=>{
    const state=read();
    await request({action:'checkpoint',id:state.composition,doc:state.master,choice:state.choice,manual:state.manual,name:title.value});
    title.value='';filter.value='all';await load();
  }));
  const compare=button(ui('比较当前帧','Compare at playhead'),safe(async()=>{
    const state=read(),scene=state.catalog.find(n=>n.id===state.composition);
    const ticket=++sequence;
    const frame=viewer?.frame()??state.frame;
    const labels=[a,b].map((select,i)=>(i?'B  ·  ':'A  ·  ')+select.selectedOptions[0].text);
    viewer?.loading();
    output.replaceChildren();
    const data=await request({action:'compareVersions',left:a.value,right:b.value,id:scene.id,frame,fps:scene.fps});
    if(ticket!==sequence||!panel.isConnected)return;
    const pair=el('div','versionPair');
    if(!viewer)output.append(pair);
    for(const [i,{image,missing}] of data.items.entries()){
      const box=el('div');pair.append(box);
      box.append(el('strong','frameName',labels[i]));
      if(!image){box.append(el('small','',missing.join('、')));continue;}
      const img=el('img');img.src=image.src;img.alt=ui('帧 ','Frame ')+image.frame;
      box.append(img,el('small','',img.alt+' · '+image.fps+' fps'));
    }
    const summary=await frameSummary(pair,data).catch(()=>ui('无法判断变化位置。','Could not locate changes.'));
    if(ticket!==sequence||!panel.isConnected)return;
    output.append(el('strong','',summary));
    const edits=(data.edits??[]).filter(n=>n.type!=='name').map(editText);
    if(data.timing)edits.push(ui('时间安排有变化','Timing changed'));
    if(edits.length){
      const rows=el('div','historyEdits');
      rows.append(el('b','',ui('从 A 到 B','A to B')));
      for(const text of edits)rows.append(el('span','',text));
      output.append(rows);
    }
    const changes=el('details','historyChanges');
    for(const edit of data.edits??[])if(edit.type==='name')changes.append(el('p','',editText(edit)));
    for(const [key,label] of [['objects',ui('对象','Objects')],['media',ui('素材','Assets')],['source',ui('绘制','Source')]]){
      const ids=data[key];
      if(ids.length)changes.append(el('p','',label+' ('+ids.length+') · '+ids.join('、')));
    }
    if(changes.childElementCount){
      changes.prepend(el('summary','',ui('技术信息','Technical details')));
      output.append(changes);
    }
    if(viewer){
      const source=state.master.manifest.compositions.find(n=>n.id===scene.id);
      viewer.present({pair,info:output,last:(source.duration??source.timing.duration)-1,
        seek:()=>compare.click(),title:ui('历史版本对比','Compare versions')});
    }
  }));
  filter.onchange=render;
  a.onchange=b.onchange=()=>{compare.disabled=a.value===b.value;sequence++;viewer?.resetComparison();output.replaceChildren();};
  const more=el('details','compareHistory');
  more.append(el('summary','',ui('比较两个历史版本','Compare historical versions')),
    field('versionA','A',a),field('versionB','B',b),compare);
  if(!viewer)more.append(output);
  const optional=[field('versionFilter',ui('筛选','Filter'),filter),more,list];
  const resume=button(ui('继续中断的清理','Resume interrupted cleanup'),safe(()=>load({action:'resumeCleanup'})));
  resume.hidden=true;
  const tips=el('details','versionTips');
  tips.append(el('summary','',ui('保存、恢复与导出说明','Saving, restoring and exporting')),
    el('p','',ui('保存版本后可继续编辑。恢复后需另行保存草稿。仅文档快照不包含旧素材或源码。','Keep editing after saving a version. Save the draft after restoring. Document snapshots omit old assets and code.')),
    el('p','',ui('可在「导出」中多选版本。复制工程目录会包含旧素材和私人意见。','Select multiple versions in Export. Project folder copies include historical assets and private notes.')));
  panel.append(heading,controls(title,create),resume,...optional,tips);
  await load();
}

export function requireMaster(choice){
  if(Object.keys(choice).length)throw Error(ui('请在母版中恢复快照','Restore from the master'));
}

export function historyDialog({get,read,pause,occupied,change,collisions},api,assertFresh){
  const trigger=get('versionHistory');
  function open(){
    if(occupied()||document.querySelector('#historyDialog'))return;
    pause();
    const focus=document.activeElement;
    const dialog=el('dialog'),notice=el('output'),preview=el('section');
    dialog.id='historyDialog';
    dialog.ariaLabel=trigger.title;
    const controller=new AbortController(),{signal}=controller;
    const snapshots=dropdown([]);
    let pending=false;
    const safe=fn=>async()=>{
      if(pending||signal.aborted)return;
      pending=true;dialog.setAttribute('aria-busy','true');notice.textContent='';
      try{await fn();}catch(error){notice.textContent=error.message;}
      finally{pending=false;dialog.removeAttribute('aria-busy');}
    };
    let at=read().frame;
    let view='both';
    function clear(){
      preview.replaceChildren();
      dialog.querySelector('.viewing')?.classList.remove('viewing');
      notice.textContent='';
    }
    function present({pair,info,last,seek,title,apply,play}){
      notice.textContent='';
      const bar=el('div','historyBar'),strip=el('div','historySeek'),tools=el('div','historyTools');
      const scrub=input(at,'range',0,last,1);
      const time=el('span');
      scrub.ariaLabel=ui('历史预览帧','History preview frame');
      scrub.oninput=()=>{time.textContent=ui('对比帧 ','Frame ')+scrub.value;};
      scrub.oninput();
      scrub.onchange=()=>{
        if(pending)return;
        at=scrub.valueAsNumber;
        seek();
      };
      strip.append(time,scrub);
      if(play)strip.append(play(scrub,time));
      const modes=el('div','historyModes');
      const setView=mode=>{
        view=mode;
        pair.classList.toggle('single',mode!=='both');
        pair.classList.toggle('draft',mode==='left');
        for(const b of modes.children)b.setAttribute('aria-pressed',String(b.dataset.mode===mode));
      };
      for(const [mode,label] of [['both',ui('并排','Side by side')],['left',apply?ui('当前稿','Draft'):'A'],['right',apply?ui('历史稿','History'):'B']]){
        const b=button(label,()=>setView(mode));
        b.dataset.mode=mode;modes.append(b);
      }
      setView(view);
      tools.append(modes,button(ui('关闭预览','Close preview'),()=>{clear();view='both';latest.focus();}));
      if(apply)tools.append(apply);
      bar.append(strip,tools);
      preview.replaceChildren(el('h3','',title),pair,info,bar);
      if(matchMedia('(max-width:740px)').matches)stage.scrollIntoView({block:'start'});
      scrub.focus({preventScroll:true});
    }
    const viewer={present,clear,frame:()=>at,
      loading:()=>{clear();notice.textContent=ui('正在比较历史版本…','Comparing versions…');},
      resetComparison:()=>{if(preview.querySelector('.versionComparison')||pending)clear();}};
    const run=button('',safe(async()=>{
      const base=read(),id=base.composition;
      requireMaster(base.choice);
      const selected=snapshots.selectedOptions[0];
      const name=selected.text;
      clear();
      notice.textContent=ui('正在比较当前稿…','Comparing draft…');
      const result=await api({action:'restore',snapshot:selected.value,id,frame:at,doc:base.current},signal);
      signal.throwIfAborted();
      notice.textContent='';
      at=result.compare[0].frame;
      const pair=el('div','versionPair');
      for(const [i,image] of result.compare.entries()){
        const img=el('img');
        img.src=image.src;img.alt=i?ui('历史版本','History'):ui('当前草稿','Draft');
        const box=el('div');box.append(el('strong','frameName',i?name:img.alt),img,el('small','',img.alt+' · '+image.frame+'f'));pair.append(box);
      }
      for(const row of dialog.querySelectorAll('.versionRows article')){
        const active=row.dataset.point===selected.value;
        row.classList.toggle('viewing',active);
      }
      const apply=button(ui('恢复到草稿','Apply to draft'),safe(async()=>{
        const check=()=>{
          signal.throwIfAborted();
          assertFresh(base,read());
          if(occupied()||read().conflict)throw Error(ui('请重新预览','Refresh preview'));
        };
        check();
        if(collisions(result.next).length&&!confirm(ui('确认覆盖手调内容？','Overwrite manual edits?')))return;
        await api({action:'checkpoint',protect:true,restoredFrom:result.restoredFrom,id,doc:base.master,manual:base.manual},signal);
        check();
        change(result.next,'ai',result);
        dialog.close();
      }));
      apply.id='historyApply';
      const source=base.current.manifest.compositions.find(s=>s.id===id);
      const destination=result.next.manifest.compositions.find(s=>s.id===id);
      const timing=source.fps!==destination.fps||JSON.stringify(source.timing)!==JSON.stringify(destination.timing);
      const duration=s=>s.duration??s.timing.duration;
      const last=Math.min(duration(source)-1,Math.ceil((duration(destination)-.5)*source.fps/destination.fps)-1);
      const play=(scrub,time)=>{
        const motionButton=button(ui('试看 1 秒','Preview 1 s'),safe(async()=>{
          const frame=at;
          notice.textContent=ui('正在准备两版画面…','Preparing previews…');
          const {motion}=await api({action:'restore',motion:true,snapshot:selected.value,id,frame,doc:base.current},signal);
          signal.throwIfAborted();
          const images=[...pair.querySelectorAll('img')];
          try{
            notice.textContent=ui('同步抽帧预览 · 无声','Sampled preview · muted');
            for(let i=0;i<motion[0].length&&pair.isConnected;i++){
              signal.throwIfAborted();
              images.forEach((img,j)=>{
                const sample=motion[j][i];
                img.src=sample.src;
                img.nextSibling.textContent=img.alt+' · '+sample.frame+'f';
              });
              scrub.value=motion[0][i].frame;
              time.textContent=(motion[0][i].frame/source.fps).toFixed(2)+' s';
              await new Promise(resolve=>setTimeout(resolve,1000/6));
            }
          }finally{
            images.forEach((img,j)=>{
              img.src=result.compare[j].src;
              img.nextSibling.textContent=img.alt+' · '+result.compare[j].frame+'f';
            });
            scrub.value=frame;time.textContent=ui('对比帧 ','Compare frame ')+frame;
            notice.textContent='';
          }
        }));
        motionButton.id='historyMotion';
        return motionButton;
      };
      const info=el('small','historyHint',timing?ui('时序不同，请核对帧号和时长','Timing differs. Check frames and duration.'):
        ui('恢复后会保留当前稿备份，新草稿需另行保存。','Restoring backs up your draft. Save the new draft separately.'));
      present({pair,info,last,play,apply,title:ui('与当前稿对比','Compare with draft'),
        seek:()=>{snapshots.value=selected.value;run.click();}});
    }));
    const back=button(ui('← 返回编辑','← Back to editor'),()=>dialog.close());
    const stage=el('div','historyStage');
    const current=el('div','historyEmpty');
    current.innerHTML=icon('layers',32);
    const prompt=el('strong'),hint=el('span');
    const latest=button(ui('预览最近版本','Preview latest version'),()=>{
      snapshots.value=latest.dataset.point;run.click();
    });
    current.append(prompt,hint,latest);
    latest.hidden=true;
    const onList=items=>{
      const available=items.find(item=>item.status!=='incomplete');
      latest.hidden=!available;
      if(available)latest.dataset.point=available.id;
      prompt.textContent=available?ui('与当前稿对比','Compare with draft'):
        items.length?ui('缺少预览依赖','Missing dependencies'):ui('还没有版本','No versions yet');
      hint.textContent=available?ui('选择版本，并排查看播放头所在帧。预览不会修改草稿。','Select a version to compare at the playhead. Your draft stays unchanged.'):
        items.length?ui('请先补齐缺失的文件。','Restore missing files first.'):ui('为当前稿命名并保存，之后可以随时对比。','Name and save your draft to compare it later.');
    };
    stage.append(back,notice,current,preview);
    dialog.append(stage);
    dialog.onclose=()=>{controller.abort();dialog.remove();focus?.focus();};
    document.body.append(dialog);
    dialog.showModal();
    versionPanel({api,read,snapshots,right:dialog,run,safe,signal,onList,viewer}).catch(e=>notice.textContent=e.message);
  }
  trigger.onclick=open;
  return open;
}
