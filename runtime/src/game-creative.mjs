import {cleanBrief} from './creation-requirements.mjs';

// Require both the advertised product and an affirmative creative request.
// Never classify a serialized prompt, an asset inventory or assistant output.
const genre=/(?:超|混合)?休闲(?:类|益智)?(?:小游戏|游戏|手游)|三消|消消乐|消除(?:类)?(?:小游戏|游戏|手游)|(?:合成|排序|解压|益智|收纳|拼图|跑酷|解谜|放置|模拟经营)(?:类)?(?:小游戏|游戏|手游)|\b(?:(?:hyper|hybrid)[ -]?)?casual[ -]+(?:mobile )?games?\b|\b(?:match[ -]?3|puzzle game|merge game)\b/i;
const ad=/广告|买量|投放(?:视频|素材|创意)|获客(?:视频|素材|创意)|\b(?:ads?|adverts?|advertisements?|ua creatives?|user acquisition creatives?)\b/i;
const task=/我要|我想要|我需要|帮我想|提供|给出|写个|修改|调整|重剪|制作|设计|生成|创作|策划|做|想(?:一|几|个|出)|写一|拍一|剪一|构思|来一|出一|给我|拆解|分析|评审|评价|评估|优化|改编|剪辑|迭代|复盘|重制|改进|精修|\b(?:create|produce|design|make|craft|generate|pitch|plan|edit|analy[sz]e|review|improve|optimi[sz]e|iterate)\b/i;
const noTask=/不要|不用|无需|别做|不想|不打算|非休闲|没有广告|不含广告|不是|不做|不需要|禁止|取消|并非|放弃|不再|\b(?:don['’]t|do not|not|never|no need to)\b/i;
const other=/教学|教程|攻略|开发|调试|投放设置|激励广告|插屏广告|横幅广告|广告按钮|广告位|广告接入|广告开关|广告系统|广告投放平台|去广告|广告组件|去掉广告|跳过广告|广告收入|广告变现|\b(?:tutorial|walkthrough|sdk|ad placement|monetization)\b/i;
const follow=/继续|接着|沿用|上一版|上条|这条|这版|刚才|原片|再改|只改|改成|换成|精修|微调|调整|卡点|首帧|片尾|\b(?:continue|revise|same ad|previous version|tweak)\b/i;

const reference=/操作指南|广告海报|广告截图|广告投放报告|文件夹|接口文档|\bskill\b|技能|提示词模板|写.{0,6}(?:文章|报告|论文)|广告.{0,15}(?:的文章|的教程|的课程|的报告)|示例|例如|举例|翻译|文案是|标题是|字幕是|文件名|作参考|当参考|为例|参考素材|广告风格|(?:参考|借鉴|模仿).{0,18}广告.{0,12}(?:制作|做|设计)|\b(?:example|filename|translate)\b/i;
const separate=/另外|切换任务|另做|另起|新项目|换个任务|改做|换成.{0,12}(?:广告|视频)|\b(?:another (?:ad|video)|new project)\b/i;

function request(text){
  if(other.test(text)||reference.test(text))return false;
  const g=text.match(genre),a=text.match(ad);
  if(!g||!a||Math.abs(g.index-a.index)>64)return false;
  if(/(?:关于|讲解|讨论|主题是|提到).{0,14}(?:休闲游戏|三消).{0,8}广告/.test(text))return false;
  const between=text.slice(Math.min(g.index,a.index),Math.max(g.index,a.index));
  if(/风格|元素|画面|录屏|作为|参考|模仿|借鉴|style|footage|reference/i.test(between))return false;
  return task.test(text)||/^(?:休闲游戏|三消游戏?)广告创意(?:方案)?$/.test(text.trim());
}

function turnIntent(turn,previous){
  const text=cleanBrief(turn).normalize('NFKC')
    .replace(/《[^》]*》|'[^'\n]+'|[^\s，,。]+\.(?:mp4|mov|png|jpe?g|wav)\b/gi,' ')
    .replace(/(?:不要|不需要|不用|无需|禁止|取消|no |without )\s*(?:旁白|字幕|配音|人声|声音|音效|背景音乐|音乐|配乐|BGM|SFX|music|voiceover|sound effects?)/gi,' ');
  let active=previous&&follow.test(text)&&!separate.test(text)&&!other.test(text)&&!reference.test(text)
    &&!/(?:制作|生成|做)(?:一个|一条|一部)/.test(text)
    &&(!ad.test(text)||genre.test(text)||/(?:这条|本条|上一版|原|当前|同一)广告|same ad/i.test(text));
  for(const sentence of text.split(/[。；;！!\n]/)){
    const clauses=sentence.split(/[，,]/).map(s=>s.trim()).filter(Boolean);
    for(const [i,part] of clauses.entries()){
      if(separate.test(part)||other.test(part))active=false;
      if(noTask.test(part)){
        if(ad.test(part)||genre.test(part))active=false;
        continue;
      }
      const before=clauses[i-1]??'';
      // Join only an explicit product introduction or promotion, never
      // unrelated keywords in different instructions.
      const linked=genre.test(before)&&/^(?:这是|游戏是|产品是|我的|我们|这款|一款|为这款)/.test(before)&&ad.test(part)||
        ad.test(before)&&/^(?:宣传|推广|产品是|游戏是|玩法是|用于推广)/.test(part)&&genre.test(part);
      if(request(part)||linked&&!noTask.test(before)&&request(before+' '+part))active=true;
    }
  }
  return active;
}

export function casualAd(brief,conversation=[]){
  let active=false;
  if(Array.isArray(conversation))for(const row of conversation.slice(-8)){
    if(typeof row?.prompt==='string')active=turnIntent(row.prompt,active);
  }
  return typeof brief==='string'&&turnIntent(brief,active);
}
