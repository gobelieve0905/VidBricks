import {ui} from '../../../src/language.mjs';
import {button,el} from './forms.mjs';
import {icon} from './icons.mjs';

// Chromium sends trackpad pinches as Ctrl+wheel. Only the surface under
// the pointer gets the gesture. Ordinary scrolling stays with the browser.
export function wheelZoom(viewport,apply,signal){
  viewport.addEventListener('wheel',event=>{
    if(!event.ctrlKey&&!event.metaKey)return;
    event.preventDefault();
    if(!event.deltaY||event.buttons)return;
    const delta=event.deltaY*(event.deltaMode===1?16:event.deltaMode===2?viewport.clientHeight:1);
    apply(Math.exp(-Math.max(-70,Math.min(70,delta))/100),event);
  },{passive:false,signal});
}

// Keep the original image as the only source for viewing and saving.
// Native scrolling clamps panning and leaves scrollbars and touch available.
export function imageZoom({dialog,head,main},image){
  const lifetime=new AbortController();
  const tools=el('div','imageZoom'),percent=el('output');
  tools.role='group';
  tools.ariaLabel=ui('图片缩放','Image zoom');
  percent.ariaLabel=ui('当前比例','Current zoom');
  percent.title=ui('捏合或 Ctrl / ⌘ + 滚轮缩放，双击切换比例','Pinch or Ctrl / ⌘ + wheel to zoom. Double-click to toggle.');
  function action(id,label,run,glyph,text){
    const node=button(text??'',run);
    if(glyph)node.innerHTML=icon(glyph);
    node.title=node.ariaLabel=label;
    node.dataset.zoom=id;
    return node;
  }
  const smaller=action('out',ui('缩小 (−)','Zoom out (−)'),()=>step(1/1.5),'minus');
  const larger=action('in',ui('放大 (+)','Zoom in (+)'),()=>step(1.5),'plus');
  const actual=action('actual',ui('原始尺寸 (1)','Actual size (1)'),()=>zoom(1),null,'1:1');
  const fit=action('fit',ui('适应窗口 (0)','Fit to view (0)'),()=>zoom(null),null,ui('适应','Fit'));
  tools.append(smaller,percent,larger,actual,fit);
  head.lastElementChild.before(tools);
  main.classList.add('imageViewport');
  main.ariaLabel=ui('图片预览，Shift 加方向键移动画面','Image preview. Shift and arrow keys to pan');
  main.tabIndex=0;
  image.draggable=false;
  const limit=16;
  let ready=false,scale=null,drag;
  const ratio=()=>scale??image.getBoundingClientRect().width/image.naturalWidth;
  const minimum=()=>Math.min(1,main.offsetWidth/image.naturalWidth,main.offsetHeight/image.naturalHeight);
  function update(){
    const value=ready?ratio():0;
    percent.textContent=value?(value<.01?'<1':Math.round(value*100))+'%':'–';
    actual.disabled=fit.disabled=!ready;
    // A vector without explicit dimensions can fit above its intrinsic
    // browser size. In that case fitting and zooming out are distinct.
    smaller.disabled=!ready||value<=minimum()||scale===null&&value<=1;
    larger.disabled=!ready||value>=limit;
    fit.ariaPressed=String(ready&&scale===null);
    actual.ariaPressed=String(ready&&scale===1);
    main.classList.toggle('canPan',ready&&(main.scrollWidth>main.clientWidth||main.scrollHeight>main.clientHeight));
  }
  function zoom(next,anchor){
    if(!ready)return;
    const before=image.getBoundingClientRect(),port=main.getBoundingClientRect();
    const x=anchor?.clientX??port.left+main.clientWidth/2,y=anchor?.clientY??port.top+main.clientHeight/2;
    scale=next;
    image.classList.toggle('scaled',scale!==null);
    image.style.width=scale===null?'':image.naturalWidth*scale+'px';
    if(scale===null)main.scrollTo(0,0);
    else if(before.width&&before.height){
      const after=image.getBoundingClientRect();
      main.scrollBy(after.left-x+(x-before.left)*after.width/before.width,
        after.top-y+(y-before.top)*after.height/before.height);
    }
    update();
  }
  function step(factor,anchor){
    if(!ready||(factor<1?smaller:larger).disabled)return;
    const value=ratio()*factor,min=minimum();
    zoom(value<=min?(min===1?1:null):Math.min(limit,value),anchor);
  }
  dialog.addEventListener('keydown',event=>{
    if(!ready||event.defaultPrevented||event.ctrlKey||event.metaKey||event.altKey||event.isComposing)return;
    if(event.target.matches?.('input,select,textarea,[contenteditable=true]'))return;
    const key=event.key;
    if(key==='0')zoom(null);
    else if(key==='1')zoom(1);
    else if(key==='+'||key==='=')step(1.5);
    else if(key==='-')step(1/1.5);
    else if(event.shiftKey&&key.startsWith('Arrow')){
      main.scrollBy(key==='ArrowRight'?64:key==='ArrowLeft'?-64:0,key==='ArrowDown'?64:key==='ArrowUp'?-64:0);
    }else return;
    event.preventDefault();
  },{signal:lifetime.signal});
  wheelZoom(main,step,lifetime.signal);
  image.ondblclick=e=>{
    if(scale!==null)zoom(null);
    else if(ready)zoom(ratio()<1?1:Math.min(limit,ratio()*2),e);
  };
  image.onpointerdown=e=>{
    if(!e.isPrimary||e.button!==0||e.pointerType==='touch'||!main.classList.contains('canPan'))return;
    image.setPointerCapture(e.pointerId);
    drag={id:e.pointerId,x:main.scrollLeft+e.clientX,y:main.scrollTop+e.clientY};
  };
  image.onpointermove=e=>{
    if(drag?.id===e.pointerId)main.scrollTo(drag.x-e.clientX,drag.y-e.clientY);
  };
  image.onlostpointercapture=e=>{if(drag?.id===e.pointerId)drag=null;};
  const resize=new ResizeObserver(update);
  resize.observe(main);
  function setReady(loaded){
    ready=loaded;
    drag=scale=null;
    image.classList.remove('scaled');
    image.style.width='';
    main.scrollTo(0,0);
    update();
  }
  function dispose(){
    resize.disconnect();
    lifetime.abort();
    tools.remove();
    main.classList.remove('imageViewport','canPan');
    main.removeAttribute('aria-label');
    main.removeAttribute('tabindex');
  }
  setReady(false);
  return {setReady,dispose};
}
