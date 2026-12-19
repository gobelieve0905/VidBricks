import {button,dropdown,el,field,input} from './forms.mjs';
import {ui} from '../../../src/language.mjs';

export async function versionPanel({api,read,snapshots,right,run,safe,signal}){
  const panel=el('section','versionPanel');
  right.append(panel);
  const request=data=>api(data,signal);
  const names={save:ui('保存','Saved'),named:ui('命名点','Named'),protect:ui('保护点','Protected'),
    restore:ui('恢复','Restored'),legacy:ui('仅文档','Document only')};
  const filter=dropdown([['all',ui('所有来源','All sources')],['pinned',ui('已固定','Pinned')],...Object.entries(names)]);
  const title=input();
  title.placeholder=ui('检查点名称','Checkpoint name');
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
    title.placeholder=items.length?ui('检查点名称','Checkpoint name'):ui('为第一个检查点命名','Name your first checkpoint');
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
      const show=button(item.name,()=>{snapshots.value=item.id;run.click();});
      show.title=label(item);
      show.disabled=item.status==='incomplete';
      const status=names[item.source]+(item.status==='incomplete'?ui(' · 缺少依赖',' · Incomplete'):
        item.status==='complete'?ui(' · 完整',' · Complete'):ui(' · 不含素材',' · No assets'));
      card.append(el('small','',status+' · '+date(item)));
      const draft=button(ui('与当前稿比较','Compare with draft'),()=>show.click());
      draft.disabled=show.disabled;
      const row=controls(show,draft);card.append(row);
      if(item.source!=='legacy'){
        const edit=patch=>load({action:'editVersion',point:item.id,patch});
        const rename=button(ui('命名','Rename'),()=>{
          const name=input(item.name);name.maxLength=120;
          const cancel=button(ui('取消','Cancel'),render);
          row.replaceChildren(name,button(ui('确定','OK'),safe(()=>edit({name:name.value.trim()}))),cancel);
          name.focus();name.select();
          name.onkeydown=e=>{if(!e.isComposing&&e.key==='Enter')row.querySelector('button').click();};
        });
        if(!item.pinned)row.append(button(ui('清理','Remove'),safe(async()=>{
          const info=await request({action:'versionUsage',point:item.id});
          const bytes=n=>n.toLocaleString()+' B';
          if(!panel.isConnected||!confirm(item.name+'\n'+ui('历史文件占用 ','History files ')+bytes(info.total)+
            '\n'+ui('多版共享 ','Shared ')+bytes(info.shared)+'\n'+ui('预计可回收 ','Reclaimable ')+bytes(info.reclaim)+
            '\n'+ui('永久清理这一个版本？','Permanently remove this version?')))return;
          await load({action:'cleanupVersion',point:item.id,token:info.token});
        })));
        row.append(rename,button(item.pinned?ui('取消固定','Unpin'):ui('固定','Pin'),safe(()=>edit({pinned:!item.pinned}))));
      }
      list.append(card);
    }
  }
  const create=button(ui('创建检查点','Create checkpoint'),safe(async()=>{
    const state=read();
    await request({action:'checkpoint',id:state.composition,doc:state.master,manual:state.manual,name:title.value});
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
  const optional=[field('versionFilter',ui('筛选','Filter'),filter),list,
    el('p','',ui('仅文档的快照不包含旧素材或源码。选择版本仅预览，应用后需保存。','Document snapshots omit old assets and code. Preview first, then apply and save.')),
    field('versionA','A',a),field('versionB','B',b),compare,output];
  const resume=button(ui('继续中断的清理','Resume interrupted cleanup'),safe(()=>load({action:'resumeCleanup'})));
  resume.hidden=true;
  panel.append(el('h3','',ui('创作历史','Version history')),controls(title,create),...optional,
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
      pending=true;notice.textContent='';
      try{await fn();}catch(error){notice.textContent=error.message;}
      finally{pending=false;}
    };
    const run=button('',safe(async()=>{
      const base=read(),id=base.composition;
      requireMaster(base.choice);
      const selected=snapshots.selectedOptions[0];
      const name=selected.text;
      preview.replaceChildren();
      notice.textContent=ui('正在比较当前稿…','Comparing draft…');
      const result=await api({action:'restore',snapshot:selected.value,id,frame:base.frame,doc:base.current},signal);
      signal.throwIfAborted();
      notice.textContent='';
      const pair=el('div','versionPair');
      for(const [i,image] of result.compare.entries()){
        const img=el('img');
        img.src=image.src;img.alt=i?ui('历史版本','History'):ui('当前草稿','Draft');
        const box=el('div');box.append(img,el('small','',img.alt+' · '+image.frame+'f'));pair.append(box);
      }
      const apply=button(ui('应用到草稿','Apply to draft'),safe(async()=>{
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
      preview.replaceChildren(el('h3','',name),pair,
        el('small','',timing?ui('时序不同，请核对帧号和时长','Timing differs. Check frames and duration.'):
          ui('应用后为未保存草稿','Applying creates an unsaved draft')),
        button(ui('放弃预览','Discard preview'),()=>preview.replaceChildren()),apply);
      apply.focus();
    }));
    dialog.append(button(ui('关闭','Close'),()=>dialog.close()),notice,preview);
    dialog.onclose=()=>{controller.abort();dialog.remove();focus?.focus();};
    document.body.append(dialog);
    dialog.showModal();
    versionPanel({api,read,snapshots,right:dialog,run,safe,signal}).catch(e=>notice.textContent=e.message);
  }
  trigger.onclick=open;
  return open;
}
