const $=s=>document.querySelector(s)
const dialog=$('dialog'),detail=$('#detail'),grid=$('#grid')
let items=[],kind='all',stop=()=>{}
const colors=['eae4fc 7551db','deefdf 25875d','ffdfd5 f46443','ffedc3 f69727','e0ebfd 3973ce','ffebd7 e2682d','f5e2ec b14e90','ddf2ef 16877d']
const guide='下载后，在 VidBricks 工程的母版里选择「导入资源包」，也可以直接拖入下载文件。动效导入后选中图层应用，音效在音频面板中使用。'
function show(item){
 stop()
 detail.replaceChildren()
 if(item)detail.append(card(item,true))
 else detail.innerHTML='<h2>如何使用组件</h2>'
 for(const text of [item?'VidBricks 原创 · v'+item.version+' · '+Math.ceil(item.package.size/1024)+' KB':'',guide,'可免费用于 VidBricks 创作。涉及原始素材再分发或商业授权，请先向作者确认。']){
  if(text){const p=document.createElement('p');p.textContent=text;detail.append(p)}
 }
 dialog.showModal()
}
$('#help').onclick=()=>show()
$('#close').onclick=()=>dialog.close()
dialog.onclose=()=>{stop();history.replaceState(null,'',location.pathname)}
function card(item,large=false){
 const node=$('template').content.firstElementChild.cloneNode(true)
 const q=s=>node.querySelector(s),stage=q('.stage'),link=q('a'),play=q('.play')
 const [bg,ink]=colors[items.indexOf(item)%colors.length].split(' ')
 stage.style.setProperty('--bg','#'+bg);stage.style.setProperty('--ink','#'+ink)
 stage.ariaLabel='预览'+item.name
 q('.time').textContent=item.duration.toFixed(2)+'s'
 q('.name').textContent=item.name
 q('.tags').textContent=(item.kind==='audio'?'音效':'动效')+' · '+item.tags
 q('.name').onclick=()=>{if(!large){history.replaceState(null,'','#'+item.id);show(item)}}
 link.href=item.package.url
 link.download=item.name+'.'+item.package.url.split('.').pop()
 link.title=link.ariaLabel='下载'+item.name
 let active=false,hover=false
 const visual=document.createElement('span')
 stage.append(visual)
 function start(auto){
  stop()
  active=true;hover=auto;play.textContent='Ⅱ'
  let animation,audio,raf
  stop=()=>{
   active=false;hover=false;play.textContent='▶'
   animation?.cancel();audio?.pause();cancelAnimationFrame(raf)
   for(const bar of visual.children)bar.classList.remove('on')
  }
  const finish=stop
  if(item.frames){
   animation=visual.animate(item.frames,{duration:item.duration*1000,iterations:auto?Infinity:1})
   animation.onfinish=finish
  }else{
   audio=new Audio(item.preview.url)
   audio.onended=finish
   audio.play().catch(finish)
   function update(){
    Array.from(visual.children).forEach((bar,i)=>bar.classList.toggle('on',i/48<audio.currentTime/item.duration))
    raf=requestAnimationFrame(update)
   }
   update()
  }
 }
 if(item.frames){
  visual.className='shape '+item.id
  stage.onpointerenter=e=>{if(e.pointerType==='mouse'&&!matchMedia('(prefers-reduced-motion: reduce)').matches)start(true)}
  stage.onpointerleave=()=>{if(hover)stop()}
 }else{
  visual.className='bars'
  for(const peak of item.peaks){const b=document.createElement('b');b.style.height=peak*100+'%';visual.append(b)}
 }
 stage.onclick=()=>active&&!hover?stop():start(false)
 return node
}
function render(){
 stop()
 const term=$('input').value.trim().toLowerCase()
 const list=items.filter(i=>(kind==='all'||i.kind===kind)&&[i.name,i.tags,i.id].join(' ').toLowerCase().includes(term))
 $('#count').textContent=list.length+' 个组件'
 grid.replaceChildren(...list.map(i=>card(i)))
 if(!list.length)grid.textContent='没有匹配的组件，请换个关键词。'
}
try{
 const res=await fetch('/library/v1/catalog.json',{cache:'no-cache'})
 items=(await res.json()).items.filter(i=>i.delivery==='public')
 render()
 $('input').oninput=render
 for(const b of document.querySelectorAll('nav button'))b.onclick=()=>{
  $('nav [aria-pressed=true]').ariaPressed='false';b.ariaPressed='true';kind=b.dataset.kind;render()
 }
 const selected=items.find(i=>i.id===location.hash.slice(1))
 if(selected)show(selected)
}catch{grid.textContent='组件目录加载失败，请刷新重试。'}
document.onvisibilitychange=()=>{if(document.hidden)stop()}
