// User turns are kept verbatim in prompt. Only requirement checks and
// automatic suggestions start over when the user explicitly changes tasks.
export function effectiveBrief(task){
  return (task?.prompt??'').slice(task?.briefStart??0);
}

export function requestedProfile(control,prior='general'){
  return control.reviewProfile??(control.newTask?'general':prior);
}

function profileCommand(c){
  if(/^(?:(?:不要|请勿|禁止|不用|别|无需)(?:再)?(?:启用|使用|开启|打开|沿用|恢复)?(?:游戏)?广告(?:专项|复核|模式)|(?:do not|don't) (?:enable|use) (?:the )?game[- ]ad (?:review|mode))$/i.test(c))return 'general';
  if(/^(?:(?:改为|改成|换成|切换到|切回)通用(?:模式|复核)|(?:退出|关闭|取消|停用|禁用)(?:游戏)?广告(?:专项|模式|复核)?|(?:不要再做|不再做)(?:游戏)?广告(?:专项|模式|复核)|switch to general(?: mode)?|(?:disable|exit) (?:the )?(?:game[- ]ad|ad) (?:review|mode))$/i.test(c))return 'general';
  if(/^(?:(?:启用|开启|打开|切换到|切回|恢复)(?:游戏)?广告(?:专项|模式|复核)|(?:enable|switch to) (?:the )?game[- ]ad (?:review|mode))$/i.test(c))return 'game-ad';
}

function reviewDirectives(source){
  // Keep dots inside file names. An asset named after a control is data.
  const commands=source.split(/[，。！；、,;!\n]+|\.(?=\s|$)/).map(c=>c.trim()
    .replace(/^(?:请|麻烦|这次|现在|帮我|please\s+|先|接着|然后|then\s+)+/i,'').trim()).filter(Boolean);
  const result={};
  let profileCommands=0;
  for(const c of commands){
    const profile=profileCommand(c);
    if(profile){
      result.reviewProfile=profile;
      profileCommands++;
    }else if(!/[?？]$/.test(c)){
      // A change of assignment can target any subject. Do not infer a
      // profile from that subject or treat a layer edit as a new task.
      if(/^(?:(?:新任务|切换任务|换个任务|另起(?:一个)?(?:项目|任务)|新项目)(?:[：:\s]|$)|(?:改做|另做(?:一条|一支|一部|新片)|(?:把)?(?:整片|全片|整个视频)(?:改成|改为|换成))\S|(?:switch to (?:a )?|start (?:a )?)?new (?:project|task)(?:[:\s]|$))/i.test(c)){
        result.newTask=true;
        delete result.reviewProfile;
      }
      if(/^(?:(?:不要再做|不再做|不做)(?:游戏)?广告(?:了)?|stop making (?:the |a )?(?:game[- ]?)?ad)$/i.test(c)){
        result.reviewProfile='general';
        result.newTask=true;
      }
    }
  }
  if(profileCommands&&profileCommands===commands.length)result.profileOnly=true;
  return result;
}

// Only explicit instructions can change the host's write boundary. Never
// use this projection as a replacement for the original message.
export function directives(text=''){
  const source=String(text).replace(/@【[^】]*】|“[^”]*”|「[^」]*」|『[^』]*』|‘[^’]*’|"[^"]*"|(?:^|\s)'[^'\n]*'|\x60[^\x60]*\x60/g,' ');
  const clauses=source.split(/[，。！；、,;!.\n]+/).map(c=>c.trim().replace(/^(?:请|麻烦|这次|现在|帮我|please\s+)+/i,'').trim()).filter(Boolean);
  const result=reviewDirectives(source);
  for(const clause of clauses){
    const c=clause.replace(/^(?:先|接着|然后|then\s+)\s*/i,'');
    // A bounded preservation instruction is not a ban on other edits.
    const editStep=/(?:然后|之后|并|再|接着|同时|直接|但|可是|不过)(?:请|帮我|可以|允许)?(?:直接)?(?:改|修改|修复|纠正|处理|替换|移动|设置|制作|调整|生成|优化|重做|重剪)/.test(c);
    if(/^(?:(?:请勿|禁止|不要|不许|别|不用|无需)(?:再)?(?:动手|操作|改稿|改|修改|改动|编辑|做修改)(?:了|任何内容|任何东西|工程|原稿|作品)?|只(?:提建议|分析|给建议|做分析|讨论|要建议|回答|看|读)|仅(?:指出问题|查看|给出意见|分析|讨论|给建议))\s*$/i.test(c)||
      (clauses.length===1&&!editStep&&/^(?:只|仅)(?:分析|评估|讨论|查看|检查)(?!后|完|再|然后)[^?？]+$/u.test(c))||
      /^(?:read[- ]only|advice only|review only|(?:do not|don't|never) (?:make (?:any )?changes|edit|modify|change)(?: (?:please|anything|this|it|yet))?)$/i.test(c))result.readOnly=true;
    if(/^(?:(?:然后|接着|随后|但|可是|不过|then\s+))(?:(?:按|用)[^不别勿禁止等先?？]*?)?(?:直接)?(?:把[^?？]*?)?(?:改|修改|修复|纠正|处理|替换|移动|设置|调整|重做|重剪|制作|edit\b|change\b)/i.test(clause)&&!/[?？]$/.test(c))result.readOnly=false;
    if(/^(?:(?:可以|允许|请)?直接|开始|着手)(?:改|修改|修复|纠正|处理|替换|移动|设置|调整|制作|做|动手)|^(?:(?:但|可是|不过)\s*)?(?:可以|允许|请)?直接(?:改|修改|修复|纠正|处理|替换|移动|设置|调整|制作|做)|^(?:go ahead (?:and )?(?:edit|make)|edit now)/i.test(c)&&!/[?？]$/.test(c))result.readOnly=false;
    if(/^(?:等我(?:选|挑|决定)|我(?:选完|选好|选择|决定)(?:后|之后)?再|在我(?:选择|选好)之前|(?:wait (?:until|for me to)|after I) (?:I )?(?:choose|pick|select)\b)/i.test(c))result.choice=true;
    if(/^(?:(?:不必|不要|无需|不用|跳过|取消)(?:再|先)?(?:审图|确认|看设计稿|试听)|(?:skip|cancel) (?:the )?(?:approval|review))$/i.test(c))result.review=false;
    else if(/^(?:(?:先|等我|请先|需要先|让我先|给我先|我想先|你先)(?:给我|让我|展示|提供|看|发|出|做|一份|一个|一下|再|请|我|\s)*(?:审图|试听|设计稿|样稿|预览稿|看样|看稿|看预览|确认(?:设计|画面|方案|样片|成片|后|再|$))|(?:等我|等待|经我|我)?确认(?:之后|后|再)(?:再)?(?:改|做|制作|动手|开始|修改)|(?:approve|review) (?:the )?(?:design|preview) first\b|wait for (?:my )?approval\b)/i.test(clause))result.review=true;
    if(/^(?:我选(?:择)?(?:第?[一二三四五六七八九十\d]+(?:个|版|种|项|套)?|(?:方案|版本)\s*[A-Z一二三四五六七八九十\d]+)|已选好|I (?:choose|pick|selected) (?:option )?[a-z\d]+)$/i.test(c))result.choice=false;
  }
  // Restrict this exception to ancillary requests, never an arbitrary
  // instruction that merely contains "unchanged" next to a new direction.
  result.ancillary=!!clauses.length&&clauses.every(c=>
    /^(?:(?:设计|画面|构图|方向)(?:保持)?不变|(?:只|仅)?(?:在)?(?:完成后|结束后|做完后|最后)?(?:再)?(?:告诉我|通知我|汇报|报告|说明|回复|提供)(?:一下)?(?:总?时长|进度|用时|结果|帧率|分辨率|总?帧数|文件大小)?|(?:keep (?:the )?design unchanged|(?:just )?(?:tell me|report|send me) (?:the )?(?:total )?(?:duration|progress|frame count)(?: when done)?|notify me when done))$/i.test(c));
  return result;
}
