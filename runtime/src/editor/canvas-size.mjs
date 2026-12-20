import {ui} from '../../../src/language.mjs';
import {checkFormat} from '../reframe.mjs';
import {button,dropdown,el,field,input,modal} from './forms.mjs';

const presets=[
  ['640x360','16:9  ·  640 × 360'],
  ['1920x1080','16:9  ·  1920 × 1080'],
  ['1080x1920','9:16  ·  1080 × 1920'],
  ['1080x1080','1:1  ·  1080 × 1080'],
  ['1080x1350','4:5  ·  1080 × 1350'],
  ['3840x2160','16:9  ·  3840 × 2160']
];

export function canvasSize(scene,apply){
  const box=modal('canvasSize',ui('画布尺寸','Canvas size'),'frame');
  box.dialog.setAttribute('aria-label',ui('画布尺寸','Canvas size'));
  const size=dropdown([...presets,['custom',ui('自定义','Custom')]]);
  const width=input(scene.width,'number',128,4096,2);
  const height=input(scene.height,'number',128,4096,2);
  const fields=el('div','canvasDimensions');
  const swap=button('⇄',()=>{
    [width.value,height.value]=[height.value,width.value];
    refresh();
  });
  swap.title=swap.ariaLabel=ui('交换宽高','Swap width and height');
  fields.append(field('canvasWidth',ui('宽度（像素）','Width (px)'),width),swap,
    field('canvasHeight',ui('高度（像素）','Height (px)'),height));
  const sample=el('div','canvasSample'),outline=el('span');
  sample.append(outline);
  const hint=ui('宽高须为 128–4096 之间的偶数。','Use even dimensions from 128 to 4096 px.');
  const note=el('small','',hint);
  box.main.append(sample,field('canvasPreset',ui('常用尺寸','Preset'),size),fields,note);
  if(scene.objects.length)box.main.append(el('small','',ui('图层位置和大小保持不变，画布外的内容不会导出。','Layers keep their positions and sizes. Content outside the canvas is clipped on export.')));
  function dimensions(){
    return checkFormat({width:width.valueAsNumber,height:height.valueAsNumber});
  }
  function refresh(){
    box.warn('');
    const key=width.value+'x'+height.value;
    size.value=presets.some(([id])=>key===id)?key:'custom';
    let w,h;
    try{({width:w,height:h}=dimensions());}
    catch{outline.hidden=true;note.classList.add('invalid');return;}
    note.classList.remove('invalid');
    outline.hidden=false;
    const scale=Math.min(188/w,86/h);
    outline.style.width=w*scale+'px';
    outline.style.height=h*scale+'px';
  }
  width.oninput=height.oninput=refresh;
  size.onchange=()=>{
    if(size.value==='custom'){width.focus();width.select();return;}
    [width.value,height.value]=size.value.split('x');
    refresh();
  };
  const confirm=button(ui('应用','Apply'),box.safe(()=>{
    const invalid=[width,height].find(n=>!n.checkValidity());
    if(invalid){invalid.focus();box.warn(hint);return;}
    apply(dimensions());
    box.dialog.close();
  }),'primary');
  confirm.id='applyCanvasSize';
  for(const n of [width,height]){
    n.required=true;
    n.onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing){e.preventDefault();confirm.click();}};
  }
  box.footer.append(button(ui('取消','Cancel'),()=>box.dialog.close()),confirm);
  refresh();box.show();size.focus();
}
