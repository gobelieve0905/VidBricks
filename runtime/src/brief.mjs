import {format} from './story.mjs';

// Ignore resolution and time codes in filenames. Later corrections win per field.
export function briefSettings(brief,defaults,manualCount=false){
  const text=brief.normalize('NFKC').replace(/@【[^】]*】/g,' ').replace(/\S+\.(?:mp4|mov|webm|png|jpe?g)\b/gi,' ');
  const last=re=>[...text.matchAll(re)].at(-1);
  const size=last(/(\d{2,5})\s*(?:px\s*)?[xX×*乘]\s*(\d{2,5})/g);
  const ratio=last(/(9\s*:\s*16|16\s*:\s*9|1\s*:\s*1|竖屏|横屏|正方形|portrait|landscape|square)/gi);
  const rate=last(/(\d+(?:\.\d+)?)\s*(?:fps\b|帧每秒|帧\s*\/\s*秒)|(?:帧率|fps)\s*[:为]?\s*(\d+(?:\.\d+)?)/gi);
  const explicit=last(/(?:时长|全长|长度|duration|总长|改成|改为|调整为)\s*[:为约]?\s*(\d+(?:\.\d+)?)\s*(秒|s(?:ec(?:onds?)?)?\b|分钟|min(?:utes?)?\b)/gi);
  const times=[...text.matchAll(/(?:^|[^\d.第到至前后每-])(\d+(?:\.\d+)?)\s*(秒|s(?:ec(?:onds?)?)?\b|分钟|min(?:utes?)?\b)(?!处|时|后|前)/gi)];
  const duration=explicit??(times.length===1?times[0]:undefined);
  const count=last(/(\d+)\s*个?\s*(?:分镜|镜头|shots?\b)/gi);
  let {width,height,seconds,fps}=defaults;
  if(size){width=Number(size[1]);height=Number(size[2]);}
  if(ratio&&(!size||text.slice(size.index,ratio.index).includes('\n'))){
    const value=ratio[1].replace(/\s/g,'');
    const expected=/^(9:16|竖屏|portrait)$/i.test(value)?[1080,1920]:
      /^(16:9|横屏|landscape)$/i.test(value)?[1920,1080]:[1080,1080];
    if(width*expected[1]!==height*expected[0])[width,height]=expected;
  }
  if(rate)fps=Number(rate[1]??rate[2]);
  if(duration)seconds=Number(duration[1])*(/^(分|m)/i.test(duration[2])?60:1);
  return format({width,height,fps,seconds,count:count?Number(count[1]):duration&&!manualCount?
    Math.min(48,seconds,Math.max(3,Math.ceil(seconds/5))):defaults.count});
}
