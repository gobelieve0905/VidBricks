import {autoSize,overflows,fitText} from '../text-fit.mjs';
import {ui} from '../../../src/language.mjs';
import {contentValue,setContentValue} from '../../../src/content.mjs';
import {editLayers} from '../../../src/layers.mjs';
import {defaults,textParts,textSpanCSS,textBoxCSS,reflow,styleRange} from '../../../src/typography.mjs';
import {checkText} from '../ready.ts';
import {el,button,field,input,dropdown,modal} from './forms.mjs';

const sizes={
  fontSize:['字号','Size',4,1024],fontWeight:['字重','Weight',100,1000],
  letterSpacing:['字间距','Tracking',-50,200,.1],lineHeight:['行高','Leading',.5,6,.05],
  stroke:['描边宽度','Stroke',0,32,.5],shadowX:['阴影 X','Shadow X',-100,100],
  shadowY:['阴影 Y','Shadow Y',-100,100],shadowBlur:['模糊','Blur',0,150],
  angle:['角度','Angle',-360,360]
};
const colors={color:['文字颜色','Color'],strokeColor:['描边颜色','Stroke color'],shadowColor:['阴影颜色','Shadow color'],gradientEnd:['渐变终点','End color']};
const optional={gradient:['渐变','Gradient'],wrap:['自动换行','Wrap']};
const fonts=['system-ui','Arial','Arial Black','Georgia','Times New Roman','Impact','PingFang SC','Microsoft YaHei','Hiragino Sans','Yu Gothic','Noto Sans CJK SC','monospace'];


export function textEditor({row,scene,read,apply,initial}) {
  const {dialog,main,footer,warn,show,safe}=modal('typography',ui('文字排版','Typography')+' · '+row.name,'text');
  const {draft,master}=read();
  const text=contentValue(draft,row,'text');
  let color=contentValue(draft,row,'color');
  let item=reflow(row.typography,text);
  const area=el('textarea');
  area.value=text;area.maxLength=4000;
  area.id='richSource';area.spellcheck=false;
  const part=el('div','typeColumn'),controls=el('div','typeColumn');
  const tools=el('div','buttonRow');
  const selected=el('span','selectionCount');
  const box=el('div','typeExample'),preview=el('div');
  const [w,h]=row.size??[scene.width,scene.height];
  const whole=button(ui('整层','Whole layer'),()=>{area.setSelectionRange(0,0);sync();});
  const reset=button(ui('清除选区样式','Clear selection style'),()=>{
    const [a,b]=range();
    if(a<b)item=styleRange(item,a,b,{});
    sync();
  });
  const repair=button(ui('已核对','Reviewed'),()=>{item={...item,review:false};sync();});
  repair.id='reviewStyle';
  tools.append(selected,whole,reset);
  box.append(preview);
  part.append(field('source',ui('选中文字可单独设置样式','Select text to style a range'),area),tools,box,
    el('small','',w+' × '+h+' px · '+ui('预览按文字框尺寸缩放','Preview scaled to the text box')));
  const form=el('div','typeGrid');controls.append(form);
  main.append(part,controls);
  const fields=new Map();
  const range=()=>[area.selectionStart,area.selectionEnd];
  function render() {
    const info=textParts(item,area.value,color);
    const fit=autoSize(scene,{...row,typography:item});
    const scale=Math.min(1,Math.max(1,box.clientWidth-28)/w,Math.max(1,box.clientHeight-26)/h);
    Object.assign(preview.style,textBoxCSS(info.base,!!fit),{width:w+'px',height:h+'px',
      transform:'translate(-50%,-50%) scale('+scale+')'});
    preview.replaceChildren();
    const issues=[];
    for(const run of info.parts) {
      const span=el('span','',run.text);
      Object.assign(span.style,textSpanCSS(run.style,!!fit));preview.append(span);
      try {checkText(run.style.fontWeight+' 32px '+run.style.fontFamily,run.text);}
      catch(err){issues.push(err.message);}
    }
    fitText(preview,fit);
    if(info.review)issues.push(ui('文字变化较大，请重选片段复核样式','Check range styles after this rewrite'));
    if(overflows(preview))issues.push(ui('文字超出图层，建议缩小字号或调整换行','Text overflows the layer. Reduce size or adjust wrapping.'));
    repair.hidden=!info.review;
    warn([...new Set(issues)].join(' · '));
  }
  function sync() {
    const [a,b]=range(),local=b>a;
    selected.textContent=local?ui('选中 ','Selected ')+[...area.value.slice(a,b)].length+ui(' 字',' characters'):ui('整层样式','Layer style');
    reset.disabled=!local;whole.classList.toggle('active',!local);
    const patch=local?item.runs.find(run=>a>=run.from&&a<run.to)?.style:{};
    const resolved={...defaults,...item.style,...(color?{color}:{}),...patch};
    for(const [key,node] of fields) {
      if(node.type==='checkbox')node.checked=resolved[key];
      else node.value=resolved[key];
    }
    render();
  }
  function add(key,label,node) {
    form.append(field(key,label,node));
    fields.set(key,node);
    node.onchange=safe(()=>{
      if(!node.checkValidity()){node.reportValidity();return;}
      const value=node.type==='checkbox'?node.checked:node.type==='number'?node.valueAsNumber:node.value;
      const [a,b]=range();
      if(key==='color'&&a===b&&color!==undefined)color=value;
      else item=styleRange(item,...(['textAlign','wrap'].includes(key)?[0,0]:[a,b]),{[key]:value});
      sync();
    });
  }
  const family=input();
  const list=el('datalist');list.id='fontFamilies';
  for(const name of fonts)list.append(new Option(name,name));
  family.setAttribute('list',list.id);controls.append(list);
  add('fontFamily',ui('字体','Font'),family);
  add('textAlign',ui('段落对齐','Align'),dropdown([
    ['left',ui('左对齐','Left')],['center',ui('居中','Center')],['right',ui('右对齐','Right')],['justify',ui('两端对齐','Justify')]
  ]));
  for(const key of ['fontSize','fontWeight','letterSpacing','lineHeight','color','wrap','stroke','strokeColor',
    'shadowX','shadowY','shadowBlur','shadowColor','gradient','gradientEnd','angle']) {
    if(sizes[key]) {
      const [zh,en,min,max,step]=sizes[key];add(key,ui(zh,en),input(defaults[key],'number',min,max,step??1));
    } else if(colors[key])add(key,ui(...colors[key]),input(defaults[key],'color'));
    else add(key,ui(...optional[key]),input(defaults[key],'checkbox'));
  }
  area.addEventListener('select',sync);
  area.onkeyup=area.onpointerup=sync;
  area.oninput=()=>{item=reflow(item,area.value);sync();};
  const accept=button(ui('应用到草稿','Apply to draft'),safe(()=>{
    if(master!==read().master)throw Error(ui('草稿已变化，请重新打开','Draft changed. Reopen typography.'));
    let next=setContentValue(draft,row,'text',area.value);
    if(color!==undefined)next=setContentValue(next,row,'color',color);
    apply(editLayers(scene,next,{[row.id]:{typography:item}}));
    dialog.close();
  }),'primary');
  accept.id='applyTypography';
  footer.append(repair,button(ui('取消','Cancel'),()=>dialog.close()),accept);
  show();
  area.focus();area.setSelectionRange(...(initial??[0,0]));sync();
  const observer=new ResizeObserver(render);observer.observe(box);
  dialog.addEventListener('close',()=>observer.disconnect());
}
