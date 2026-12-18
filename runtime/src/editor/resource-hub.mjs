import {editResources} from '../../../src/resources.mjs';
import {isMaster} from '../editions.mjs';
import {ui} from '../../../src/language.mjs';
import {button,el,modal,input} from './forms.mjs';
import {importPart,custom} from './custom-parts.mjs';

export function resourceHub({scene,read,select,change,request,error,pause,recent=[]},catalog){
  const call=body=>request('/resources',{...body,version:read().version,revision:read().revision});
  let records=recent,writing=Promise.resolve();
  const record=items=>{
    const entries=items.slice(0,40).map(({type,key})=>({type,key}));
    records=[...entries,...records.filter(t=>!entries.some(e=>e.type===t.type&&e.key===t.key))].slice(0,40);
    writing=writing.then(()=>call({action:'recent',items:entries})).catch(error);
  };
  const recentItems=()=>records.map(t=>(t.type==='asset'?catalog.assets:catalog.components).get(t.key)).filter(Boolean);
  function open(items=[]){
    pause();
    const box=modal('resourceHub',ui('本机公共库','Local library'),'folder');
    const search=input('','search'),list=el('div','publicList');
    search.placeholder=ui('查找公共资源','Search shared resources');
    const note=el('p','',ui('跨工程使用独立副本。移出公共库不会删除工程文件。','Projects use independent copies. Removing an item leaves project files intact.'));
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
            const {doc,root}=importPart(current,scene,frame,result);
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
        const remove=button(ui('移出','Remove'),run(async()=>{
          if(!confirm(ui('从公共库移出？ ','Remove from shared library? ')+item.name))return;
          await call({action:'remove',id:item.id});rows=rows.filter(r=>r.id!==item.id);render();
        }));
        row.append(name,el('small','',type),take,remove);list.append(row);
      }
      if(!list.children.length)list.append(el('p','',ui('暂无资源。右键素材或自定义组件，选择「加入公共库」。','Right-click media or custom components to share them.')));
    };
    search.oninput=render;
    void run(async()=>{
      for(const t of items){
        const n=t.rows.find(n=>catalog.selection.includes(n.id))??t.rows[0];
        const extra=t.type==='component'&&custom(n)?{instance:n.id,composition:scene.id,doc:read().current}:{path:t.path};
        await call({action:'share',name:t.name,meta:t.meta,...extra});
      }
      rows=await call({action:'list'});render();
    })();
  }
  return {record,recentItems,open};
}
