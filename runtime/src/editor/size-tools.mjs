import {ui} from '../../../src/language.mjs';
import {el,input,field,button,dropdown} from './forms.mjs';
import {heading,row} from './production.mjs';
import {comparison,modelPicker} from './assistant.mjs';
import {addEdition,updateEdition} from '../editions.mjs';
import {preset,formats,checkFormat,checkRule} from '../reframe.mjs';
import {assertFresh} from '../guard.mjs';

export function sizeTools(ctx) {
  const {master,id,data,base,safe,work,choice,target,save}=ctx;
  if(target==='size') {
    const item=data.sizes.find(v=>v.id===choice.size);
    adjust(ctx,item);suggest(ctx);
  }
  const edge=input(Math.min(base.width,base.height),'number',128,4096);
  edge.id='shortEdge';
  const chips=el('div','buttonRow sizeChips');
  const selected=new Set();
  for(const ratio of formats) {
    const label=el('label');
    const box=input(false,'checkbox');
    box.dataset.ratio=ratio;
    box.onchange=()=>{if(box.checked)selected.add(ratio);else selected.delete(ratio);};
    if(!data.sizes.some(s=>s.name===ratio)) {box.checked=true;selected.add(ratio);}
    label.append(box,ratio);chips.append(label);
  }
  const add=button(ui('生成所选画幅','Add selected sizes'),safe(()=>{
    if(!selected.size)throw Error(ui('请勾选预设','Select a preset'));
    let doc=master,active;
    for(const ratio of selected) {
      const resolution=checkFormat(preset(ratio,edge.valueAsNumber));
      const name=data.sizes.some(v=>v.name===ratio)?ratio+' · '+resolution.width:ratio;
      const made=addEdition(doc,id,'size',name,{...resolution,safe:5,rules:{}});
      active??={size:made.item.id};doc=made.doc;
    }
    save(doc,active);
  }),'primary');
  add.id='addSizes';
  const width=input(base.width,'number',128,4096,2),height=input(base.height,'number',128,4096,2);
  const custom=button(ui('添加自定义尺寸','Add custom'),safe(()=>{
    const resolution=checkFormat({width:width.valueAsNumber,height:height.valueAsNumber});
    const {doc,item}=addEdition(master,id,'size',width.value+'×'+height.value,{...resolution,rules:{},safe:5});
    save(doc,{size:item.id});
  }));
  custom.id='addCustomSize';
  work.append(heading(ui('添加画幅','Add sizes'),ui('短边按比例取整为视频可用尺寸。动画时序和音轨继续继承。','Sizes use even dimensions and inherit timing and audio.')),
    chips,row(field('short',ui('短边（像素）','Short edge (px)'),edge),add),
    row(field('width',ui('宽度','Width'),width),field('height',ui('高度','Height'),height),custom));
}
function adjust(ctx,item) {
  const {master,id,work,choice,safe,save,bound,studio,frame,get}=ctx;
  const area=input(item.safe??5,'number',0,35);area.id='safeArea';
  const modify=fn=>save(updateEdition(master,id,choice,fn));
  const toggle=button(ui('在画布上显示安全区','Show safe area'),safe(()=>{
    const check=get('viewMenu').querySelector('[data-guide="1"]');
    if(!check.checked)check.click();
  }));
  const apply=button(ui('更新安全区','Set padding'),safe(()=>modify(v=>checkFormat({...v,safe:area.valueAsNumber}))));
  work.append(heading(ui('构图与安全区','Composition and safety margin')),
    row(field('safeArea',ui('安全边距（%）','Safe padding (%)'),area),apply,toggle));
  const rows=bound.graph.all.filter(n=>!n.audio&&!n.removed&&!n.group&&n.id===n.source);
  if(!rows.length)return;
  const defaultId=rows.find(n=>studio.selection().includes(n.id))?.id??
    rows.find(n=>n.cutIn<=frame&&frame<n.cutOut&&n.content?.asset)?.id??rows[0].id;
  const layer=dropdown(rows.map(n=>[n.id,n.name+' · '+n.cutIn+'–'+(n.cutOut-1)]),defaultId);
  layer.id='sizeLayer';
  const form=el('div','editionFields');
  work.append(field('layout',ui('独立调整图层','Layer in this size'),layer),form);
  const setRule=(key,rule)=>{
    modify(value=>{
      const rules={...value.rules};
      if(Object.keys(rule).length)rules[key]=checkRule(rule);else delete rules[key];
      return {...value,rules};
    });
    const next=document.getElementById('sizeLayer');
    if(next){next.value=key;next.onchange();}
  };
  function show() {
    const key=layer.value,n=bound.graph.nodes.get(key);
    const original=item.rules?.[key]??{},pending={...original};
    const grid=el('div','ruleGrid');
    function add(name,title,control) {
      const label=field(name,title,control);
      control.onchange=()=>{
        const value=control.type==='checkbox'?control.checked:control.type==='number'?control.valueAsNumber:control.value;
        pending[name]=value;
        if(name==='anchorX')delete pending.x;
        if(name==='anchorY')delete pending.y;
      };
      if(Object.hasOwn(original,name)) {
        const reset=button('↶',safe(e=>{
          e.preventDefault();const rule={...original};delete rule[name];setRule(key,rule);
        }));
        reset.title=ui('恢复此项继承','Reset this field');reset.dataset.ruleReset=name;label.append(reset);
      }
      grid.append(label);
    }
    const auto=['auto',ui('自动','Auto')],center=['center',ui('居中','Center')];
    add('anchorX',ui('横向锚点','Horizontal'),dropdown([auto,['left',ui('左','Left')],center,['right',ui('右','Right')]],original.anchorX??'auto'));
    add('anchorY',ui('纵向锚点','Vertical'),dropdown([auto,['top',ui('上','Top')],center,['bottom',ui('下','Bottom')]],original.anchorY??'auto'));
    add('scale',ui('尺寸（%）','Scale (%)'),input(original.scale??100,'number',10,400));
    add('offsetX',ui('水平边距 / 偏移','X margin / offset'),input(original.offsetX??0,'number',-4096,4096));
    add('offsetY',ui('垂直边距 / 偏移','Y margin / offset'),input(original.offsetY??0,'number',-4096,4096));
    add('safe',ui('约束到安全区','Keep safe'),input(original.safe??true,'checkbox'));
    if(n.content?.text!==undefined)add('wrap',ui('自动换行','Wrap text'),input(original.wrap??true,'checkbox'));
    if(['Artwork','Video'].includes(n.component)) {
      add('fit',ui('素材适配','Image fit'),dropdown([['cover',ui('填满裁切','Cover')],['contain',ui('完整显示','Contain')]],original.fit??'cover'));
      add('focusX',ui('横向焦点（%）','Focus X (%)'),input(original.focusX??50,'number',0,100));
      add('focusY',ui('纵向焦点（%）','Focus Y (%)'),input(original.focusY??50,'number',0,100));
      add('zoom',ui('裁切放大（%）','Crop zoom (%)'),input(original.zoom??100,'number',100,400));
      for(const k of ['width','height'])add(k,k==='width'?ui('框宽（%）','Width (%)'):ui('框高（%）','Height (%)'),
        input(original[k]??Math.round(100*n.size[k==='width'?0:1]/item[k]),'number',1,100));
    }
    const apply=button(ui('应用构图','Apply layout'),safe(()=>setRule(key,pending)),'primary');
    apply.id='applyFraming';
    form.replaceChildren(grid,row(apply,button(ui('恢复图层构图','Reset layout'),safe(()=>setRule(key,{})))));
    if('x'in original||'y'in original)form.prepend(el('small','',ui('AI 中心位置（%） · ','AI center (%) · ')+(original.x??'—')+' / '+(original.y??'—')));
  }
  layer.onchange=show;show();
}
function suggest(ctx) {
  const {id,master,frame,choice,work,api,safe,run,warn,read,save,draw,studio}=ctx;
  const details=el('details','editionAI');details.id='aiFraming';
  details.append(el('summary','',ui('AI 辅助构图','AI layout')));
  const model=modelPicker(api,warn),prompt=el('textarea');prompt.id='framingBrief';
  const scope=dropdown([['shot',ui('当前镜头','Current shot')],['selection',ui('选中图层','Selection')],['all',ui('整个合成','All')]]);
  const generate=button(ui('构图提议','Preview layout'),safe(async()=>{
    const token=read();
    const result=await run(ui('正在试排并渲染…','Rendering layout…'),signal=>api({action:'framing',id,doc:master,choice,frame,
      scope:{kind:scope.value,ids:studio.selection()},model:model.value,prompt:prompt.value},signal));
    if(!result)return;
    work.replaceChildren(heading(ui('画幅精修','Layout edits'),result.changes.join(' / ')),comparison(result.compare),
      row(button(ui('放弃','Discard'),()=>draw()),button(ui('应用到此画幅','Apply to this size'),safe(()=>{
        assertFresh(token,read());save(result.next);
      }),'primary')));
    work.scrollTop=0;
  }));
  generate.id='previewFraming';
  const fields=el('div','editionFields');
  fields.append(row(field('scope',ui('范围','Scope'),scope),field('model',ui('模型','Model'),model)),
    field('brief',ui('构图要求','Brief'),prompt),row(generate));
  details.append(fields);work.append(details);
}
