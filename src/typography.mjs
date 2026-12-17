// Ranges use the same UTF-16 indices as textarea.selectionStart/End. They are
// ordered, non-overlapping and anchored to their original text, never to pixels.
const record=x=>!!x&&typeof x==='object'&&!Array.isArray(x);
const ranges={fontSize:[4,1024],fontWeight:[100,1000],letterSpacing:[-50,200],lineHeight:[.5,6],
  stroke:[0,32],shadowX:[-100,100],shadowY:[-100,100],shadowBlur:[0,150],angle:[-360,360]};
const colors=['color','strokeColor','shadowColor','gradientEnd'];
export const defaults={fontFamily:'system-ui',fontSize:28,fontWeight:700,letterSpacing:0,lineHeight:1.25,
  textAlign:'center',color:'#ffffff',stroke:0,strokeColor:'#000000',shadowX:0,shadowY:0,shadowBlur:0,
  shadowColor:'#121215',gradient:false,gradientEnd:'#ff9c59',angle:100,wrap:true};

export function validTextStyle(style) {
  return record(style)&&Object.entries(style).every(([key,value])=>{
    if(Object.hasOwn(ranges,key))return Number.isFinite(value)&&value>=ranges[key][0]&&value<=ranges[key][1];
    if(colors.includes(key))return typeof value==='string'&&/^#[a-f\d]{6}$/i.test(value);
    if(key==='fontFamily')return typeof value==='string'&&value.length<=120&&!!value.trim()&&!/[;{}<>\\\n\0]/.test(value);
    if(key==='textAlign')return ['left','center','right','justify'].includes(value);
    if(key==='gradient'||key==='wrap')return typeof value==='boolean';
    return false;
  });
}
export function validTypography(item) {
  return record(item)&&Object.keys(item).every(k=>['basis','style','runs','review'].includes(k))&&
    typeof item.basis==='string'&&item.basis.length<=4000&&validTextStyle(item.style)&&
    (item.review===undefined||typeof item.review==='boolean')&&Array.isArray(item.runs)&&
    item.runs.every((r,i)=>record(r)&&Object.keys(r).every(k=>['from','to','style'].includes(k))&&
      Number.isSafeInteger(r.from)&&Number.isSafeInteger(r.to)&&r.from>=0&&r.from<r.to&&
      r.to<=item.basis.length&&(!i||item.runs[i-1].to<=r.from)&&validTextStyle(r.style));
}

function compact(runs) {
  const result=[];
  for(const run of runs) {
    if(run.from>=run.to||!Object.keys(run.style).length)continue;
    const prev=result.at(-1);
    if(prev?.to===run.from&&JSON.stringify(prev.style)===JSON.stringify(run.style))prev.to=run.to;
    else result.push({...run});
  }
  return result;
}
const cuts=(text,index)=>index>0&&index<text.length&&/[\uDC00-\uDFFF]/.test(text[index]);

export function reflow(item,text) {
  if(!item)return {basis:text,style:{},runs:[]};
  if(!validTypography(item))throw Error('文字排版数据无效');
  const {basis,runs}=item;
  if(basis===text)return item;
  let start=0,oldEnd=basis.length,end=text.length;
  while(start<oldEnd&&start<end&&basis[start]===text[start])start++;
  if(cuts(text,start)||cuts(basis,start))start--;
  while(oldEnd>start&&end>start&&basis[oldEnd-1]===text[end-1]){oldEnd--;end--;}
  if(cuts(text,end)||cuts(basis,oldEnd)){end++;oldEnd++;}
  const delta=end-oldEnd,updated=[];
  let review=item.review;
  for(const run of runs) {
    const {from,to,style}=run;
    if(start===oldEnd&&to===start&&/\d/.test(basis[start-1])&&/^[\d.,]+$/.test(text.slice(start,end)))
      updated.push({from,to:end,style});
    else if(to<=start)updated.push(run);
    else if(from>=oldEnd)updated.push({from:from+delta,to:to+delta,style});
    else if(from<=start&&to>=oldEnd)updated.push({from,to:to+delta,style});
    else {
      // If a wider rewrite retained the styled fragment verbatim, move it
      // only when its new location is unique and still in the original order.
      const fragment=basis.slice(from,to);
      const pos=text.indexOf(fragment);
      if(pos>=start&&pos+fragment.length<=end&&text.lastIndexOf(fragment)===pos&&pos>=(updated.at(-1)?.to??0)) {
        updated.push({from:pos,to:pos+fragment.length,style});
      } else {
        if(from<start)updated.push({from,to:start,style});
        if(to>oldEnd)updated.push({from:end,to:to+delta,style});
        review=true;
      }
    }
  }
  return {basis:text,style:item.style,runs:compact(updated),...(review?{review:true}:{})};
}

export function styleRange(item,from,to,patch) {
  if(!validTypography(item)||!validTextStyle(patch)||![from,to].every(Number.isSafeInteger)||
    from<0||to>item.basis.length||from>to)throw Error('样式或选区超出范围');
  if(cuts(item.basis,from))from--;
  if(cuts(item.basis,to))to++;
  if(from===to)return {...item,style:{...item.style,...patch}};
  const breaks=new Set([0,from,to,item.basis.length]);
  for(const r of item.runs){breaks.add(r.from);breaks.add(r.to);}
  const sorted=[...breaks].sort((a,b)=>a-b),runs=[];
  let index=0;
  for(let i=1;i<sorted.length;i++) {
    const a=sorted[i-1],b=sorted[i];
    while(item.runs[index]&&item.runs[index].to<=a)index++;
    const r=item.runs[index],style=r&&r.from<=a?r.style:{};
    const chosen=a>=from&&b<=to;
    runs.push({from:a,to:b,style:chosen?Object.keys(patch).length?{...style,...patch}:{}:style});
  }
  return {...item,runs:compact(runs)};
}

export function textParts(item,text,color,fontFamily) {
  const {style,runs,review}=reflow(item,text);
  const base={...defaults,...(fontFamily?{fontFamily}:{}),...style,color:color??style.color??defaults.color};
  const parts=[];
  let index=0;
  for(const run of runs) {
    if(index<run.from)parts.push({text:text.slice(index,run.from),style:base});
    parts.push({text:text.slice(run.from,run.to),style:{...base,...run.style}});
    index=run.to;
  }
  if(index<text.length)parts.push({text:text.slice(index),style:base});
  return {base,parts,review};
}
const cssSize=(size,fit)=>fit?'var(--vidbricks-fit-size, '+size+'px)':size+'px';
export function textBoxCSS(style,fit=false) {
  return {width:'100%',height:'100%',overflow:'hidden',whiteSpace:style.wrap?'pre-wrap':'pre',
    overflowWrap:style.wrap?'anywhere':'normal',textAlign:style.textAlign,fontSize:cssSize(style.fontSize,fit),
    fontFamily:style.fontFamily,lineHeight:String(style.lineHeight)};
}
export function textSpanCSS(s,fit=false) {
  return {fontFamily:s.fontFamily,fontSize:cssSize(s.fontSize,fit),fontWeight:String(s.fontWeight),
    color:s.gradient?'transparent':s.color,letterSpacing:s.letterSpacing+'px',lineHeight:String(s.lineHeight),
    WebkitTextStroke:s.stroke+'px '+s.strokeColor,paintOrder:'stroke fill',
    textShadow:s.shadowX||s.shadowY||s.shadowBlur?[s.shadowX+'px',s.shadowY+'px',s.shadowBlur+'px',s.shadowColor].join(' '):'none',
    ...(s.gradient?{backgroundImage:'linear-gradient('+s.angle+'deg,'+s.color+','+s.gradientEnd+')',backgroundClip:'text'}:{})};
}
