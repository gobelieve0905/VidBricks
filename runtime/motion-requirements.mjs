import {cleanBrief,staticOutputClause} from './src/creation-requirements.mjs';
import {mediaType} from './media-library.mjs';

// A topic, quoted caption or reference name is not a visual deliverable.
// Absence of a motion request never requires the output to be still.
const topic=/(?:介绍|讲解|讲述|讲授|讨论|谈谈|讲座|原理|历史|教程|示意图|说明文字|科普|示例|例如|比如|假设|假如|假想|是否|为什么|如何|关于|分析|研究|参考|借鉴|沿用|保留|样式|风格|主题|标题写|文案|字样|字幕写|写上|写成|写着|文字为|[?？])|\b(?:about|example|lecture|explain|discuss|history|tutorial|reference|style|caption|quote|text reads|preserve|keep|what if)\b/i;
const revoked=/^(?:请)?(?:别再?|勿)|(?:不要|不得|不能|禁止|取消|去掉|不需要|无需)|\b(?:do not|don't|cancel|remove)\b/i;
const negative=/(?:不要|不需要|不必|无需|不用|不做|不加|不播放|不是|不含|取消|禁止|静止|静态|不动|无动画|去掉|避免)|\b(?:do not|don't|never|no|without|static|still|avoid|remove|cancel)\b/i;
const trajectory=/(?:让|使|要求|需要|必须|开始|持续|连续|一直|来回|匀速|加速|减速|沿着?|朝向?|向|往|随时间|从.+到).+运动$|(?:开始|持续|连续|一直|来回|匀速|加速|减速|随时间)运动$/;
const create=/(?:制作|生成|创建|创作|交付|做|改为|改成|加入|添加|加上|需要|要求|必须有|设计)/;
const animatedOutput=/(?:动画|动效)(?:视频|短片|片段|效果)?$/;
const animation=/^(?:逐帧动画|动画视频|\d+\s*秒动画)$|^(?:please\s+)?(?:animate\b|(?:make|create|generate|produce|add)\b.*\b(?:animation|animated (?:video|clip|short|film))(?:$| (?:of|where|showing|with)\b))/i;
// A rotation value can describe a pose. Require a temporal predicate.
// Compound actions can continue after an explicit movement instruction.
const movement=/(?:飞入|飞出|滑入|滑出|旋出|弹跳|跳动|转动|动起来|移动起来|运动起来|旋转起来|连续旋转|旋转一圈|旋转一周|淡入|淡出|发生变化|随时间变化)(?:起来|进场|出场|画面|屏幕|到中心|一圈|一周|不停|循环|一次|两次|\d+次|\d+秒)?(?:$|(?:并|再|然后|后|接着|随后)(?:停|继续|移|变|转|退|飞|消失|放大|缩小))|\b(?:flies in|fly in|slides? in|fades? in|fades? out|moves? across|bounces?|rotates?|spins?|changes? over time)(?:$| and\b)/i;
const playback=/(?:播放|播出|放映)(?:指定的?|这段|一段|原始|选中的?|完整的?|该|原|素材|\s)*(?:视频|片段|影片|短片|原片|画面|录像|动画)(?:\s*\d+秒)?$|(?:视频|片段|影片|短片|原片|画面|录像|动画)(?:开始|连续|循环|完整|正常)?播放$|\bplay (?:the |a |this |that |selected |original |video )*(?:video|clip|film|footage|animation)$/i;
function commandText(message){
  // Keep only the media type of a direct playback operand. Never parse
  // the filename itself as instructions or infer playback from a mention.
  const generic=message.replace(/(播放|播出|放映|\bplay)\s*@【(?:素材|Media)\s*·\s*([^】]+)】/gi,
    (token,verb,file)=>mediaType(file.trim())?.startsWith('video/')?verb+(/^play$/i.test(verb)?' clip':'视频'):token);
  return cleanBrief(generic).replace(/『[^』]*』|(?:^|\s)'[^'\n]*'/g,' ');
}
// Independent directives can follow a topic or a preservation clause.
// Keep negated lists and explanations together.
function directives(clause){
  if(/^(?:请)?(?:不要|禁止|避免|无需|不用)|^(?:please )?(?:do not|don't|never|avoid)\b/i.test(clause.trim()))return [clause];
  return clause.split(/(?:并且?|然后|接着|同时)(?=(?:请|再)?(?:让|使|需要|要求|必须))|\band(?: then)?\s+(?=(?:animate|play|make)\b)/i);
}
export function motionRequested(...messages){
  // A retraction only cancels the matching request. Keep independent
  // subjects active and preserve the full source messages in the task.
  const required=new Set();
  const key=part=>part.trim().replace(/^(?:请|please\s+)?(?:让|使)?/i,'').trim().toLowerCase();
  for(const message of messages){
    for(const clause of commandText(message??'').split(/[，,。；;！!\n]|\.(?=\s|$)/).flatMap(directives)){
      const part=clause.trim();
      if(staticOutputClause(part)){required.clear();continue;}
      if(!part||topic.test(part))continue;
      if(revoked.test(part)){
        required.delete(key(part.replace(revoked,'')));
        continue;
      }
      if(negative.test(part))continue;
      if(animatedOutput.test(part)&&create.test(part)||animation.test(part)||movement.test(part)||playback.test(part)||trajectory.test(part))
        required.add(key(part));
    }
  }
  return required.size>0;
}
