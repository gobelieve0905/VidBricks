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
      const status=names[item.source]+(item.status==='incomplete'?ui(' · 缺少依赖',' · Incomplete'):'');
      card.append(el('small','',status+' · '+date(item)));
      const row=controls(show);card.append(row);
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
  panel.append(el('h3','',ui('创作历史','Version history')),controls(title,create),
    field('versionFilter',ui('筛选','Filter'),filter),list,
    el('p','',ui('仅文档的快照不包含旧素材或源码。选择版本仅预览，应用后需保存。','Document snapshots omit old assets and code. Preview first, then apply and save.')),
    field('versionA','A',a),field('versionB','B',b),compare,output);
  panel.append(el('small','',ui('复制工程目录会包含旧素材和私人意见。','Copying the project folder includes historical assets and private notes.')),
    button(ui('继续中断的清理','Resume interrupted cleanup'),safe(()=>load({action:'resumeCleanup'}))));
  await load();
}
