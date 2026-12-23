import {canvasRequest,hypothetical,cleanBrief,wholeVideoBrief,imageRequest} from '../creation-requirements.mjs';
// Scope is resolved locally before sharing the request. Ambiguous edits on
// existing layers stay scoped. Explicit overrides always take precedence.
export function intent(text,{selected=false,master=true,preview=false,video=false,empty=false}={}){
  const value=text.replace(/@【[^】]*】/g,' ').trim();
  if(/^(?:请)?(?:版本历史|查看版本历史|恢复快照|查看快照|打开快照|恢复历史版本|restore snapshot|show snapshots)$/i.test(value))return 'restore';
  if(master&&/先(?:给我)?看(?:看)?分镜|先出分镜|先做分镜|仅生成分镜|只做分镜|storyboard first|review plan/i.test(value))return 'generate';
  if(/^(?:撤回上一步|撤销上一步|撤回上轮|undo)$/i.test(value))return 'undo';
  if(/^(?:(?:恢复|回到|退回|还原)(?:上一个版本|上一版|上版|上次预览)|restore previous|previous version)[。.!！]?$/i.test(value))return preview?'previous':'restore';
  if(master&&!selected&&hypothetical(value)&&/改|调整|换|what if/i.test(value)&&!/只提建议|只分析|不要修改/.test(value))return 'generate';
  const creationRequest=master&&!selected&&/^(?:(?:请|麻烦|帮我|请帮我|直接|给我)\s*)*(?:制作|生成|创建|创作|做一|make |create |generate )/i.test(value)&&
    /视频|动画|广告|短片|video|animation/i.test(value)&&!/建议|分析|不要|不能|如何|为什么|是否|教程|流程|方案|思路|方法|怎么|能否/.test(value);
  if(creationRequest&&/[?？]$/.test(value))return 'generate';
  // A preservation clause in an edit request does not turn it into a question.
  const request=value.replace(/不要(?:修改|改动)\s*(?:其他|其它|其余|别的|剩余|未选中|选区外|范围外|时段外)[^。；，,;\n]*/g,'').trim();
  if(!request||/只提建议|只分析|不要修改|不要改动|给.{0,6}建议|有什么问题|怎么样|怎么看|如何|为什么|你觉得|能否|是否|[?？]$|^(why|what|how|can you explain|review|suggest)\b/i.test(request))return 'consult';
  if(!selected&&imageRequest(value))return 'consult';
  const canvas=canvasRequest(text,selected);
  if(master&&canvas)return canvas.only?'refine':'generate';
  // Route by the requested action. The topic of a reference cannot
  // authorize a larger scope or choose a specialized review profile.
  const task=cleanBrief(value);
  const produce=/制作|直接做|生成|拍一|剪一|做成|重做|创作|创建|\b(?:make|create|generate|produce)\b/i.test(task);
  if(!produce&&/(?:创意|构思|方案|思路)$|^(?:请|帮我)?(?:分析|评审|复盘|评价|评估|拆解|构思|策划|想一)|\b(?:analy[sz]e|review|pitch|plan)\b/i.test(task)&&
    !/只改|调整|优化|精修|迭代|修改|做一|来一|出一/.test(task))return 'consult';
  if(master&&!selected&&/^(?:请|帮我|我需要|我要)?(?:做一|来一|出一)|\b(?:create|make|generate|produce)\b/i.test(task)
    &&!/只改|调整|优化|精修|迭代|修改|评估/.test(task))return 'generate';
  if(master&&/(?:^|[。；，,])\s*(?:(?:请|这次)\s*)?(?:沿用旧玩法|沿用已有玩法|基于已有工程)|(?:第.\s*镜|首镜).*(?:后面|之后|后续|第二镜)/i.test(cleanBrief(value)))return 'generate';
  if(master&&(wholeVideoBrief(value)||/整片重做/.test(value)||!selected&&/重新生成/.test(value)))return 'generate';
  if(/重构|重新设计|重新布局|重排|替换场景|rebuild|redesign|rearrange/i.test(value))return 'rebuild';
  if(selected||/@【(?:图层|镜头|组件|Shot|Layer|Part) · /i.test(text)||!master)return 'refine';
  if(/第\s*[一二三四五六七八九十\d]+\s*个?镜头|\bshot\s*#?\d+/i.test(value))return 'refine';
  if(!video&&!empty&&/修改|调整|优化|缩短|改成|保留|放大|缩小|只改|精修|\b(edit|change|adjust|shorten)\b/i.test(value))return 'refine';
  if(!empty&&/再大一点|再小一点|晚一点|提前一点|慢一点|快一点|弹出来|往[上下左右]移/.test(value))return 'refine';
  if(video||empty||/TSX|Canvas|SVG|生成|制作|创建|创作|动画|视频|参考|\b(create|animate|generate|video)\b/i.test(value))return 'generate';
  return 'refine';
}
// The UI may label a question as a consultation. A question mark or
// tentative wording never removes editing tools from a native conversation.
export function messageAction(text,context={}){
  const action=intent(text,context);
  // Only an explicit instruction to review is read-only. A title containing
  // "read only" or a request to preserve other layers is still editable.
  const instruction=text.replace(/@【[^】]*】|“[^”]*”|「[^」]*」|"[^"]*"|\x60[^\x60]*\x60/g,' ').trim();
  if(/(?:请勿|禁止|不要|不许)(?:动手|操作|改稿)|仅(?:指出问题|查看|给出意见)|只(?:提建议|分析|给建议|做分析|讨论|要建议|回答)|仅(?:分析|讨论|给建议)|(?:不要|不许|别)(?:修改|改动)(?=$|[，。！、,;；\s])|\b(?:read[- ]only|advice only|review only|do not (?:make (?:any )?changes|edit)|don't edit)(?=$|[.,;!?\n]|\s+(?:please|anything|this|it)\b)/i.test(instruction))return 'consult';
  if(action!=='consult')return action;
  return context.selected||context.master===false?'refine':'generate';
}
export function shotScope(text,shots=[]){
  const number=text.replace(/@【[^】]*】/g,' ').match(/第\s*([一二三四五六七八九十]+|\d+)\s*个?镜头|\bshot\s*#?(\d+)/i);
  if(!number)return;
  const n=number[1]||number[2];
  const digit=c=>'零一二三四五六七八九'.indexOf(c);
  const [tens,ones]=n.split('十');
  const index=/^\d+$/.test(n)?Number(n):ones==null?digit(n):10*(tens?digit(tens):1)+(ones?digit(ones):0);
  const shot=shots?.[index-1];
  if(!shot)throw Error('找不到指定镜头 / Shot not found');
  return {kind:'range',from:shot.from,to:shot.to};
}
export function chatTitle(text){
  const clean=text.replace(/@【[^】]*】/g,' ').replace(/\S+\.(?:mp4|mov|webm|png|jpg|wav)\b/gi,' ')
    .replace(/\s+/g,' ').replace(/^(?:请|帮我|请帮我|参考|这个视频的呈现方式|的玩法|生成一个|制作一个|\s)+/g,'').trim();
  return clean.split(/[。！？!；]/)[0].slice(0,36)||'…';
}
