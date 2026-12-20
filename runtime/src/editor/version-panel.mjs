import {button,dropdown,el,field,input} from './forms.mjs';
import {ui} from '../../../src/language.mjs';

export async function versionPanel({api,read,snapshots,right,run,safe,signal}){
  const panel=el('section','versionPanel');
  right.append(panel);
  const request=data=>api(data,signal);
  const names={save:ui('保存','Saved'),named:ui('命名版本','Named'),protect:ui('修改前备份','Protected'),
    restore:ui('恢复','Restored'),legacy:ui('仅文档','Document only')};
  const filter=dropdown([['all',ui('所有来源','All sources')],['pinned',ui('已固定','Pinned')],...Object.entries(names)]);
  const title=input();
  title.placeholder=ui('版本名称','Version name');
  title.maxLength=120;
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
      select.replaceChildren();
      for(const item of items){
        const option=new Option(label(item),item.id);
        if(select===snapshots&&item.status==='incomplete')option.disabled=true;
        select.add(option);
      }
      select.selectedIndex=Math.min(index,items.length-1);
    }
    compare.disabled=!items.length;
    render();
  }
  function render(){
    list.replaceChildren();
    const shown=items.filter(n=>filter.value==='all'||(filter.value==='pinned'?n.pinned:n.source===filter.value));
    if(!shown.length)list.append(el('small','',ui('暂无版本','No versions')));
    for(const item of shown){
      const card=el('article');
      card.dataset.point=item.id;
      const show=button((item.pinned?'★ ':'')+item.name,()=>{snapshots.value=item.id;run.click();});
      show.title=label(item);
      show.disabled=item.status==='incomplete';
      const status=names[item.source]+(item.status==='incomplete'?ui(' · 缺少依赖',' · Incomplete'):
        item.status==='complete'?ui(' · 完整',' · Complete'):ui(' · 不含素材',' · No assets'));
      card.append(el('small','',status+' · '+date(item)));
      const draft=button(ui('与当前稿比较','Compare with draft'),()=>show.click());
      draft.disabled=show.disabled;
      const row=controls(show,draft);card.append(row);
      const manage=el('details');
      manage.append(el('summary','',ui('管理版本','Manage version')));
      const actions=controls();
      manage.append(actions);
      if(item.source!=='legacy'){
        const edit=patch=>load({action:'editVersion',point:item.id,patch});
        const rename=button(ui('命名','Rename'),()=>{
          const name=input(item.name);name.maxLength=120;
          const cancel=button(ui('取消','Cancel'),render);
          row.replaceChildren(name,button(ui('确定','OK'),safe(()=>edit({name:name.value.trim()}))),cancel);
          name.focus();name.select();
          name.onkeydown=e=>{if(!e.isComposing&&e.key==='Enter')row.querySelector('button').click();};
        });
        card.append(manage);
        if(!item.pinned)actions.append(button(ui('清理','Remove'),safe(async()=>{
          const info=await request({action:'versionUsage',point:item.id});
          const bytes=n=>n.toLocaleString()+' B';
          if(!panel.isConnected||!confirm(item.name+'\n'+ui('历史文件占用 ','History files ')+bytes(info.total)+
            '\n'+ui('多版共享 ','Shared ')+bytes(info.shared)+'\n'+ui('预计可回收 ','Reclaimable ')+bytes(info.reclaim)+
            '\n'+ui('永久清理这一个版本？','Permanently remove this version?')))return;
          await load({action:'cleanupVersion',point:item.id,token:info.token});
        })));
        actions.append(rename,button(item.pinned?ui('取消固定','Unpin'):ui('固定','Pin'),safe(()=>edit({pinned:!item.pinned}))));
      }
      list.append(card);
    }
  }
  const create=button(ui('保存命名版本','Save named version'),safe(async()=>{
    const state=read();
    await request({action:'checkpoint',id:state.composition,doc:state.master,choice:state.choice,manual:state.manual,name:title.value});
    title.value='';filter.value='all';await load();
  }));
  const compare=button(ui('比较当前帧','Compare at playhead'),safe(async()=>{
    const state=read(),scene=state.catalog.find(n=>n.id===state.composition);
    const ticket=++sequence;
    output.replaceChildren();
    const data=await request({action:'compareVersions',left:a.value,right:b.value,id:scene.id,frame:state.frame,fps:scene.fps});
    if(ticket!==sequence||!panel.isConnected)return;
    const pair=el('div','versionPair');output.append(pair);
    for(const {image,missing} of data.items){
      const box=el('div');pair.append(box);
      if(!image){box.append(el('small','',missing.join('、')));continue;}
      const img=el('img');img.src=image.src;img.alt=ui('帧 ','Frame ')+image.frame;
      box.append(img,el('small','',img.alt+' · '+image.fps+' fps'));
    }
    if(data.identical)output.append(el('small','',ui('此帧画面相同','Identical frame')));
    if(data.timing)output.append(el('small','',ui('时序不同','Timing differs')));
    for(const [key,label] of [['objects',ui('对象','Objects')],['media',ui('素材','Assets')],['source',ui('绘制','Source')]]){
      const ids=data[key];
      if(ids.length)output.append(el('p','',label+' ('+ids.length+') · '+ids.join('、')));
    }
  }));
  filter.onchange=render;
  a.onchange=b.onchange=()=>{sequence++;output.replaceChildren();};
  const more=el('details','compareHistory');
  more.append(el('summary','',ui('比较两个历史版本','Compare historical versions')),
    field('versionA','A',a),field('versionB','B',b),compare,output);
  const optional=[field('versionFilter',ui('筛选','Filter'),filter),list,
    el('p','',ui('仅文档的快照不包含旧素材或源码。选择版本仅预览，应用后需保存。','Document snapshots omit old assets and code. Preview first, then apply and save.')),
    more];
  const resume=button(ui('继续中断的清理','Resume interrupted cleanup'),safe(()=>load({action:'resumeCleanup'})));
  resume.hidden=true;
  panel.append(el('h3','',ui('版本历史','Version history')),controls(title,create),
    el('small','',ui('保存当前稿后可继续修改。在「导出」中选择多个版本一起导出。','Keep editing after saving a version. Select multiple versions in Export.')),...optional,
    el('small','',ui('复制工程目录会包含旧素材和私人意见。','Copying the project folder includes historical assets and private notes.')),resume);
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
    const run=button('',safe(async()=>{
      const base=read(),id=base.composition;
      requireMaster(base.choice);
      const selected=snapshots.selectedOptions[0];
      const name=selected.text;
      preview.replaceChildren();
      notice.textContent=ui('正在比较当前稿…','Comparing draft…');
      const result=await api({action:'restore',snapshot:selected.value,id,frame:at,doc:base.current},signal);
      signal.throwIfAborted();
      notice.textContent='';
      at=result.compare[0].frame;
      const pair=el('div','versionPair');
      for(const [i,image] of result.compare.entries()){
        const img=el('img');
        img.src=image.src;img.alt=i?ui('历史版本','History'):ui('当前草稿','Draft');
        const box=el('div');box.append(img,el('small','',img.alt+' · '+image.frame+'f'));pair.append(box);
      }
      for(const row of dialog.querySelectorAll('.versionRows article')){
        const active=row.dataset.point===selected.value;
        row.classList.toggle('viewing',active);
        if(active){
          let thumb=row.querySelector('img');
          if(!thumb){thumb=el('img');thumb.alt='';row.prepend(thumb);}
          thumb.src=result.compare[1].src;
        }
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
      const flip=button(ui('单幅对照','Single view'),()=>{
        pair.classList.toggle('single');
        flip.textContent=pair.classList.contains('single')?ui('并排对照','Side by side'):ui('单幅对照','Single view');
        toggle.hidden=!pair.classList.contains('single');
      });
      const toggle=button(ui('切换当前稿 / 历史稿','Toggle draft / history'),()=>pair.classList.toggle('draft'));
      toggle.hidden=true;
      const duration=s=>s.duration??s.timing.duration;
      const last=Math.min(duration(source)-1,Math.ceil((duration(destination)-.5)*source.fps/destination.fps)-1);
      const scrub=input(at,'range',0,last,1);
      const time=el('span','',ui('对比帧 ','Compare frame ')+at);
      scrub.ariaLabel=ui('历史预览帧','History preview frame');
      scrub.oninput=()=>{time.textContent=ui('对比帧 ','Compare frame ')+scrub.value;};
      scrub.onchange=()=>{
        if(pending)return;
        at=scrub.valueAsNumber;snapshots.value=selected.value;run.click();
      };
      const strip=el('div','historySeek');
      const play=button(ui('试看 1 秒','Preview 1 s'),safe(async()=>{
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
      play.id='historyMotion';
      strip.append(time,scrub,play);
      preview.replaceChildren(el('h3','',name),pair,strip,flip,toggle,
        el('small','',timing?ui('时序不同，请核对帧号和时长','Timing differs. Check frames and duration.'):
          ui('应用后为未保存草稿','Applying creates an unsaved draft')),
        button(ui('放弃预览','Discard preview'),()=>preview.replaceChildren()),apply);
      apply.focus();
    }));
    const back=button(ui('← 返回编辑','← Back to editor'),()=>dialog.close());
    const stage=el('div','historyStage');
    const current=el('div','historyEmpty',ui('选择版本，对比播放头所在的画面','Select a version to compare at the playhead'));
    stage.append(back,notice,current,preview);
    dialog.append(stage);
    dialog.onclose=()=>{controller.abort();dialog.remove();focus?.focus();};
    document.body.append(dialog);
    dialog.showModal();
    versionPanel({api,read,snapshots,right:dialog,run,safe,signal}).catch(e=>notice.textContent=e.message);
  }
  trigger.onclick=open;
  return open;
}
