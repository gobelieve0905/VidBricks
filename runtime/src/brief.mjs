import {canvasRequest,cleanBrief} from './creation-requirements.mjs';
import {format} from './story.mjs';

// Ignore resolution and time codes in filenames. Later corrections win per field.
function parseBrief(brief){
  const text=cleanBrief(brief).normalize('NFKC').replace(/\S+\.(?:mp4|mov|webm|mkv|png|jpe?g|svg|webp|wav|mp3)\b/gi,' ')
    .replace(/(?:宽度?|width)\s*[:为]?\s*(\d+)\s*(?:px|像素)?\s*[,，]?\s*(?:高度?|height)\s*[:为]?\s*(\d+)/gi,'$1×$2')
    .replace(/(\d+)\s*分(?:钟)?\s*(\d+)\s*秒/g,(_,m,s)=>(Number(m)*60+Number(s))+'秒');
  const last=re=>[...text.matchAll(re)].at(-1);
  const sizes=[...text.matchAll(/(\d{2,5})\s*(?:px\s*)?[xX×*乘]\s*(\d{2,5})/g)];
  const size=sizes.filter(m=>{
    const clause=text.slice(0,m.index).split(/[,。;!\n]/).at(-1);
    return !/(?:不要|别改|不改|保持|禁止)/.test(clause)&&
      (!/(?:参考|素材|原图|背景图|源视频|图层|按钮|图标|图片|标题|文字|logo)/i.test(clause)||/输出|画布|成片/.test(clause));
  }).at(-1);
  const output=text.split(/[,。;!\n]/).filter(c=>!/(?:素材|原图|参考|输入|图层|背景图|追加|补上|增加|延长|缩短|不改|保留)/.test(c)||/输出|画布|成片|总长/.test(c)).join('\n');
  const specLast=re=>[...output.matchAll(re)].at(-1);
  const ratio=specLast(/(9\s*:\s*16|16\s*:\s*9|1\s*:\s*1|竖屏|横屏|正方形|portrait|landscape|square)/gi);
  const rate=specLast(/(\d+(?:\.\d+)?)\s*(?:fps\b|帧每秒|帧\s*\/\s*秒)|(?:帧率|fps)\s*[:为]?\s*(\d+(?:\.\d+)?)/gi);
  const total=output
    .replace(/(?:第\s*[\d一二三四五六七八九十]+\s*(?:个?镜头|幕|段)|每(?:个)?镜头|片头|片尾|开头|结尾|转场|淡入|淡出|停留|延迟|前|后|第|shot\s*\d+)\s*[:为约]?\s*(?:时长|持续)?\s*\d+(?:\.\d+)?\s*(?:秒|分钟|s\b|sec(?:onds?)?\b)/gi,' ');
  const explicit=[...total.matchAll(/(?:时长|全长|长度|duration|总长|改成|改为|调整为)\s*[:为约]?\s*(\d+(?:\.\d+)?)\s*(秒|s(?:ec(?:onds?)?)?\b|分钟|min(?:utes?)?\b)/gi)].at(-1);
  const times=[...total.matchAll(/(?:^|[^\d.第到至前后每-])(\d+(?:\.\d+)?)\s*(秒|s(?:ec(?:onds?)?)?\b|分钟|min(?:utes?)?\b)(?!处|时|后|前)/gi)];
  const duration=explicit??(times.length===1?times[0]:undefined);
  const count=last(/(\d+)\s*个?\s*(?:分镜|镜头|shots?\b)/gi);
  return {text,size,ratio,rate,duration,count};
}

// Keep explicit answers separate from project defaults and inferred aspect ratios.
export function missingVideoSpecs(brief){
  const {size,duration,text}=parseBrief(brief);
  const delegated=text.split(/[，。！；,\n]/).filter(s=>
    /(?:由你|你来|你自己|自行|自主|你看着|交给你|你定|按默认|用默认|沿用当前|沿用工程|you decide|use defaults)/i.test(s)&&
    !/(?:不|勿|别|禁止|不要|do not|don't)/i.test(s));
  const both=delegated.some(s=>/规格|所有参数|全部设置|均用默认|use defaults/i.test(s));
  return {size:!size&&!both&&!delegated.some(s=>/分辨率|尺寸|画幅|像素|宽高|resolution|dimensions/i.test(s)),
    duration:!duration&&!both&&!delegated.some(s=>/时长|片长|长度|秒数|duration|length/i.test(s))};
}

function canvas(brief,defaults,{text,size,ratio,rate,duration}){
  let {width,height,seconds,fps}=defaults;
  if(size){width=Number(size[1]);height=Number(size[2]);}
  if(ratio&&(!size||text.slice(size.index,ratio.index).includes('\n'))){
    const value=ratio[1].replace(/\s/g,'');
    const expected=/^(9:16|竖屏|portrait)$/i.test(value)?[1080,1920]:
      /^(16:9|横屏|landscape)$/i.test(value)?[1920,1080]:[1080,1080];
    if(width*expected[1]!==height*expected[0])[width,height]=expected;
  }
  const canvas=canvasRequest(brief);
  if(canvas&&(!ratio||!size||ratio.index<size.index||!text.slice(size.index,ratio.index).includes('\n'))){
    width=canvas.width;height=canvas.height;
  }
  if(rate)fps=Number(rate[1]??rate[2]);
  if(duration)seconds=Number(duration[1])*(/^(分|m)/i.test(duration[2])?60:1);
  return {width,height,fps,seconds};
}
export function briefCanvas(brief,defaults){
  return canvas(brief,defaults,parseBrief(brief));
}
export function briefSettings(brief,defaults,manualCount=false){
  const parsed=parseBrief(brief);
  const {count,duration}=parsed;
  const {width,height,fps,seconds}=canvas(brief,defaults,parsed);
  return format({width,height,fps,seconds,count:count?Number(count[1]):duration&&!manualCount?
    Math.min(48,Math.round(seconds*fps),Math.max(1,Math.floor(seconds)),Math.max(3,Math.ceil(seconds/5))):defaults.count});
}
