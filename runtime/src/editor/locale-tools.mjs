import {ui} from '../../../src/language.mjs';
import {field,el,button,dropdown,input} from './forms.mjs';
import {row,heading} from './production.mjs';
import {modelPicker} from './assistant.mjs';
import {addEdition,updateEdition,translationTable} from '../editions.mjs';
import {mergeTranslation,needsReview,subtitleLines} from '../localization.mjs';
import {textWarnings,mediaWarnings} from './inspect.mjs';
import {dimensions} from './insert.mjs';
import {lengthOf} from '../insert.mjs';

const label=(box,text)=>{const l=el('label','inlineCheck');l.append(box,text);return l;};
export function localeTools(ctx) {
  const {id,master,work,target,data,choice,save,safe}=ctx;
  if(target==='locale') {
    const item=data.locales.find(l=>l.id===choice.locale);
    copyEditor(ctx,item);
    languageStyle(ctx,item);
    localMedia(ctx,item);
  }
  const names=el('textarea');names.id='languageNames';
  names.placeholder=ui('例如，简体中文、English、日本語','Example: English, 日本語, Français');
  const add=button(ui('添加语言','Add languages'),safe(()=>{
    const list=names.value.split(/[、,，\n]/).map(v=>v.trim()).filter(Boolean);
    if(!list.length)throw Error(ui('请填写语言名称','Enter the language names'));
    let doc=master,first;
    for(const name of list) {
      const made=addEdition(doc,id,'locale',name,{translations:{},media:{}});
      first??=made.item;doc=made.doc;
    }
    save(doc,{locale:first.id});
  }),'primary');
  add.id='addLocales';
  work.append(heading(ui('添加语言','Add languages'),ui('换行或逗号分隔。默认沿用母版原文。','Separate with commas or new lines. Starts with original copy.')),names,row(add));
}
function copyEditor(ctx,item) {
  const {id,master,work,save,safe,api,run,warn,choice,bound,scene,select,dialog,choose}=ctx;
  const rows=translationTable(master,id);
  const translations=structuredClone(item.translations??{});
  const controls=row();
  const model=modelPicker(api,warn),brief=input();
  brief.placeholder=ui('可选，例如「口语化，每行尽量短」','Optional tone or length');
  const editor=el('div','editionFields');
  const table=el('table','copyTable');table.id='copyTable';
  const head=el('thead'),header=el('tr'),body=el('tbody');
  for(const title of [ui('来源与原文','Source'),item.name,ui('锁定','Lock')])header.append(el('th','',title));
  head.append(header);table.append(head,body);
  const filter=dropdown([['all',ui('全部','All')],['review',ui('待复核','Review')],['missing',ui('未翻译','Untranslated')],['locked',ui('已锁定','Locked')]]);
  const note=el('small','copyState');
  const changed=()=>{note.textContent=ui('有未应用的译文，请先应用再切换。','Apply the edits before switching.');};
  const glossary=el('textarea');
  glossary.id='localeGlossary';
  glossary.value=item.glossary??'';
  glossary.placeholder=ui('每行一条，填写原文和指定译法','One source term and preferred translation per line');
  glossary.oninput=changed;
  const apply=button(ui('应用文案表','Apply copy'),safe(()=>{
    save(updateEdition(master,id,choice,v=>({...v,translations,glossary:glossary.value.trim()})));
  }),'primary');
  apply.id='applyTranslations';
  function draw() {
    body.replaceChildren();
    for(const source of rows) {
      const {id:keyId,key,text,name}=source;
      const saved=translations[key];
      if(filter.value==='review'&&!needsReview(saved,source)||filter.value==='missing'&&(saved||source.literal)||
        filter.value==='locked'&&!saved?.locked)continue;
      const line=el('tr');line.dataset.key=key;
      const info=el('td'),target=el('td'),lock=el('td');
      const show=button(name,safe(()=>{
        choose(master,{...choice,...(source.variant?{variant:source.variant}:{})});
        dialog.close();select([keyId],Math.floor((source.from+source.to)/2));
      }));
      show.title=ui('定位到图层','Locate layer')+' · '+key;
      info.append(show,el('div','',text));
      const edit=el('textarea');
      edit.maxLength=4000;edit.value=saved?.text??text;
      edit.setAttribute('aria-label',name+' · '+item.name);
      const check=input(!!saved?.locked,'checkbox');
      check.setAttribute('aria-label',ui('锁定译文','Lock translation')+' · '+name);
      const alerts=el('div','warning');
      function inspect() {
        const n=bound.graph.nodes.get(keyId);
        alerts.replaceChildren();
        if(n) {
          // A first translation is measured before it is applied. The
          // current bound view still contains the original in this case.
          const first=translations[key]&&!Object.hasOwn(scene.localeFit??{},keyId)&&
            item.type?.fit!==false&&!n.disabled&&!n.typography?.runs.some(r=>r.style.fontSize!==undefined);
          const preview=first?{...n,fitSize:n.typography?.style?.fontSize??28}:n;
          alerts.textContent=textWarnings(preview,bound.values,scene,edit.value).map(a=>a.message).join(' / ');
        }
        if(needsReview(translations[key],source)) {
          const review=button(ui('原文变更 · 确认译文','Source changed · Approve translation'),()=>{update();inspect();});
          review.dataset.review=key;
          alerts.append(review);
        }
      }
      function update() {
        translations[key]=mergeTranslation(translations[key],source,edit.value,check.checked);
        changed();
      }
      edit.oninput=safe(()=>{update();inspect();});
      check.onchange=safe(()=>{
        const previous=translations[key];
        update();
        if(previous)translations[key].source=previous.source;
        inspect();
      });
      const clear=button(ui('继承','Reset'),()=>{
        delete translations[key];edit.value=text;check.checked=false;changed();inspect();
      });
      target.append(edit,alerts);lock.append(check,clear);line.append(info,target,lock);body.append(line);
      inspect();
    }
    if(!body.children.length){const cell=el('td','',ui('没有匹配的文案','No matching rows'));cell.colSpan=3;const line=el('tr');line.append(cell);body.append(line);}
  }
  filter.onchange=draw;
  const scope=dropdown([['all',ui('全部未锁译文','All unlocked')],['new',ui('仅缺失和待复核','Missing or stale')]]);
  const translate=button(ui('AI 翻译','Translate'),safe(async()=>{
    const doc=updateEdition(master,id,choice,v=>({...v,translations,glossary:glossary.value.trim()}));
    const result=await run(ui('正在翻译未锁定文案…','Translating unlocked text…'),signal=>
      api({action:'translate',id,doc,locale:item.id,prompt:brief.value,model:model.value,onlyNew:scope.value==='new'},signal));
    if(!result)return;
    Object.assign(translations,result.translations);draw();
    note.textContent=ui('待确认译文 · ','Review translations · ')+result.count;
  }));
  translate.id='translateCopy';
  controls.append(filter,scope,translate,apply);
  const list=el('div','copyScroll');list.append(table);
  editor.append(row(field('model',ui('翻译模型','Model'),model),field('tone',ui('语气与长度','Style and length'),brief)),field('glossary',ui('本语言术语表','Glossary for this language'),glossary),controls,note,list);
  const count=rows.filter(r=>needsReview(translations[r.key],r)).length;
  work.append(heading(ui('文案表','Copy table')+' · '+rows.length+(count?' · '+ui('待复核 ','Review ')+count:''),
    ui('包含母版和独立开头。锁定可阻止重译。点对象名称定位。','Includes creative versions. Locks protect manual translations. Click a layer to inspect it.')),editor);
  draw();
}
function languageStyle({work,master,id,choice,save,safe},item) {
  const prefs=item.type??{};
  const family=input(prefs.family??'');family.placeholder='system-ui';family.id='localeFamily';
  const size=input(prefs.scale??100,'number',40,200);
  const align=dropdown([['',ui('继承','Inherit')],['left',ui('左','Left')],['center',ui('中','Center')],['right',ui('右','Right')]],prefs.align??'');
  const lineHeight=input(prefs.lineHeight??'','number',.5,6,.05);
  const fit=input(prefs.fit!==false,'checkbox'),wrap=input(prefs.wrap!==false,'checkbox');
  const grid=el('div','ruleGrid');
  grid.append(field('family',ui('字体','Font'),family),field('scale',ui('字号（%）','Scale (%)'),size),
    field('align',ui('对齐','Align'),align),field('height',ui('行高','Line height'),lineHeight));
  const apply=button(ui('应用排版','Apply type'),safe(()=>{
    if(!size.checkValidity()||!size.value||!lineHeight.checkValidity())throw Error(ui('请检查字号或行高','Check scale and line height'));
    const type={family:family.value.trim(),scale:size.valueAsNumber,align:align.value,wrap:wrap.checked,fit:fit.checked};
    if(lineHeight.value)type.lineHeight=lineHeight.valueAsNumber;
    save(updateEdition(master,id,choice,v=>({...v,type})));
  }));
  apply.id='applyLocaleType';
  work.append(heading(ui('本语言排版','Language typography')),grid,row(label(wrap,ui('换行','Wrap')),label(fit,ui('适配字框','Fit text')),apply));
}
function localMedia(ctx,item) {
  const {id,master,choice,base,work,save,safe,updateLibrary,upload,scene,bound,select,dialog,warn}=ctx;
  const picker=el('input');picker.type='file';picker.multiple=true;picker.hidden=true;picker.id='localImport';
  picker.accept='image/*,audio/*,video/*';
  const add=button(ui('导入本地素材','Import media'),()=>picker.click());
  const voice=dropdown([]);voice.id='voiceFile';
  const start=input(item.voice?.from??0,'number',0,lengthOf(scene)-1);
  const options=base.objects.filter(n=>n.content?.asset);
  const layer=dropdown(options.map(n=>[n.id,n.name+' · '+n.from]));layer.id='localLayer';
  const media=dropdown([]);media.id='localMedia';
  function populate(node,kind,value) {
    node.replaceChildren(new Option(ui('沿用母版','Inherit'),''));node.options[0].value='';
    for(const file of updateLibrary.files())if(file.kind===kind)node.add(new Option(file.name,file.path));
    if(value&&![...node.options].some(o=>o.value===value)){
      const missing=new Option(ui('待重新绑定 · ','Missing · ')+value,value);
      missing.disabled=true;node.add(missing);
    }
    node.value=value??'';
  }
  layer.onchange=()=>populate(media,options.find(n=>n.id===layer.value)?.content.asset.kind,item.media?.[layer.value]?.path);
  function refresh() {
    const previous=voice.options.length?voice.value:item.voice?.path;
    const selected=media.options.length?media.value:item.media?.[layer.value]?.path;
    populate(voice,'audio',previous);
    voice.options[0].textContent=ui('不添加配音','No voice');
    populate(media,options.find(n=>n.id===layer.value)?.content.asset.kind,selected);
  }
  picker.onchange=safe(async()=>{
    const list=[...picker.files];picker.value='';
    const {failed}=await upload(list);warn(failed.join(' / '));refresh();
  });
  refresh();
  const apply=button(ui('应用素材','Apply media'),safe(async()=>{
    if([media,voice].some(node=>node.selectedOptions[0]?.disabled))
      throw Error(ui('请替换缺失的素材或明确解除绑定','Replace missing media or clear its binding'));
    const items={...item.media};
    if(media.value) {
      const file=updateLibrary.file(media.value);
      const {duration}=await dimensions(file);
      items[layer.value]={...file,...(duration?{duration}:{})};
    }else delete items[layer.value];
    let file;
    if(voice.value) {
      const voiceFile=updateLibrary.file(voice.value);
      const {duration}=await dimensions(voiceFile);
      if(!Number.isFinite(duration)||!start.checkValidity()||!start.value)throw Error('配音时长或入点无效');
      file={...voiceFile,from:start.valueAsNumber,duration};
    }
    save(updateEdition(master,id,choice,v=>({...v,media:items,voice:file})));
  }));
  apply.id='applyLocalMedia';
  const grid=el('div','twoFields');
  if(options.length)grid.append(field('source',ui('替换图层','Layer'),layer),field('media',ui('本地化素材','Localized media'),media));
  grid.append(field('voice',ui('配音','Voice-over'),voice),field('voiceFrom',ui('配音入点（帧）','Voice in frame'),start));
  work.append(heading(ui('本地化素材与配音','Media and voice-over')),grid,row(picker,add,apply));
  for(const n of bound.graph.all)for(const issue of mediaWarnings(n,scene)) {
    const locate=button(n.name+' · '+issue.message,()=>{dialog.close();select([n.id],n.cutIn);},'active');
    locate.dataset.alert=n.id;work.append(row(locate));
  }
  const area=el('textarea');area.id='localeCaptions';
  area.value=item.subtitleText??'';area.placeholder=ui('粘贴 SRT，或每行填入点帧、出点帧和文字，例如 0 90 气泡初夏','Paste SRT, or type start frame, end frame and text per line.');
  const y=input(item.captionY??82,'number',5,95);
  const applySubtitles=button(ui('应用字幕','Apply subtitles'),safe(()=>{
    const captions=subtitleLines(area.value,scene);
    if(!y.value||!y.checkValidity())throw Error(ui('字幕高度需要 5–95','Use 5–95 for caption placement'));
    save(updateEdition(master,id,choice,v=>({...v,captions,subtitleText:area.value,captionY:y.valueAsNumber})));
  }));
  applySubtitles.id='applySubtitles';
  work.append(heading(ui('独立字幕','Subtitles'),ui('每条字幕生成独立文字层，出点不含在内。','One editable layer per caption. End frames are exclusive.')),area,
    row(field('captionY',ui('纵向位置（%）','Vertical position (%)'),y),applySubtitles));
}
