// Only user messages enter this ledger. Old rows remain available for
// attribution. Range resolution always takes the newest matching row.
export const cleanBrief=text=>text.replace(/@【[^】]*】|“[^”]*”|「[^」]*」|"[^"]*"|‘[^’]*’|`[^`]*`/g,' ').trim();
// A delivery check needs an action and its object. A subject of discussion,
// a label, or a note about how to read an attachment is not an action.
function gameplayClause(text){
  const subject=text.match(/玩法|游戏机制|游戏逻辑|游戏操作|\b(?:gameplay|game mechanics?)\b/i);
  if(!subject||/^(?:例如|比如|示例|example|e\.g\.)|[?？]/i.test(text))return;
  const before=text.slice(0,subject.index).split(/并且|并(?=演示|展示|呈现|模拟)|然后|接着|\band(?: then)?\b/i).at(-1).trim();
  const after=text.slice(subject.index+subject[0].length).trim();
  if(/(?:保持|保留|沿用|不要改|不改|不改变)|\b(?:keep|preserve|do not change|don't change)\b/i.test(before))return;
  if(/(?:不要|禁止|不必|不用|无需|取消|不需要|不展示|不参考|^别再?|without|do not|don't|\bno\b)/i.test(before))return false;
  if(/(?:介绍|关于|讲解|讲述|谈谈|讨论|分析|科普|文案|标题写|写上|字幕写)|\b(?:about|discuss|explain|describe|history of|caption|lecture on)\b/i.test(before))return;
  if(/^(?:的?\s*(?:历史|原理|介绍|概念|讲解|说明|术语|定义|分析|海报|封面)|history\b|theory\b|analysis\b|guide\b)/i.test(after))return;
  if(/(?:仅|只)(?:作|做|用作|供|用于)?(?:参考|参照|借鉴)|(?:作为|用作|仅供|仅作|只作)$|\b(?:only as|for reference)\b/i.test(before)||
    /^(?:仅供|仅作|只作|作为)?参考|\breference only\b/i.test(after))return;
  if(/(?:参考|参照|照着|仿照|复刻|按原片)|\b(?:follow|replicate|recreate|based on)\b/i.test(before))return 'reference';
  if(/(?:演示|展示|呈现|模拟)|\b(?:show|demonstrate|simulate)\b/i.test(before)||
     /^(?:演示|展示|操作过程|demo(?:nstration)?\b)/i.test(after)||
     (!after&&/(?:制作|设计|创建|生成)/.test(before))||
     (/^(?:video|clip)\b/i.test(after)&&/\b(?:make|create|produce)\b/i.test(before)))return 'demonstrate';
}
export function gameplayRequest(...messages){
  let request;
  for(const message of messages){
    const text=cleanBrief(message??'').replace(/『[^』]*』|(?:^|\s)'[^'\n]*'/g,' ');
    let still=false;
    for(const clause of clausesOf(text)){
      if(staticOutputClause(clause.trim())){request=undefined;still=true;continue;}
      const value=gameplayClause(clause.trim());
      if(still&&value==='reference')continue;
      if(value==='demonstrate')still=false;
      if(value===false&&request?.value==='demonstrate'&&/参考|参照|借鉴|\breference\b/i.test(clause))continue;
      if(value!==undefined)request=value?{value,raw:clause.trim()}:undefined;
    }
  }
  return request;
}
export const staticClause=/^(?:(?:改成|改为|只要|只需|只做|仅做|制作|一张|生成|换成|全片|整个画面|画面|整片|成片|全部|请|保持|用|做成?)\s*)*(?:(?:静态|静止|静帧|不动)(?:画面|图片|示意图|海报|封面|插画|单图|图卡|不动|展示)?|(?:不要|取消|不用|不做|不需要|无需|去掉|禁止|无)(?:任何|所有|全部|加)?(?:动画|动效|运动))$|^(?:(?:keep|make) (?:it|the (?:whole )?(?:scene|image|frame)) (?:still|static)|(?:no|without|remove|cancel) (?:any |all )?(?:motion|animation)|(?:static|still) (?:image|poster|frame|cover|illustration))$/i;
// The subject may qualify a still deliverable. Keep the production verb
// anchored so a request to freeze one object cannot cancel another action.
export function staticOutputClause(text){
  if(staticClause.test(text))return true;
  const make=text.match(/^(?:请|帮我|这次|最终|只需|只要|仅需|仅要|\s)*(?:(?:参考|参照|借鉴|仿照|按照|照着).+?)?(?:制作|生成|创作|设计|做成?|改成|改为|换成|输出)/);
  if(make)return /^(?:一张|一幅|一个)?(?:[^并]*的)?(?:静态|静止|静帧)(?:画面|图片|示意图|海报|封面|插画|单图|图卡)(?:并(?:且)?保留.+)?$/.test(text.slice(make[0].length).trim());
  return /^(?:please\s+)?(?:make|create|generate|produce|design)\s+(?:(?:a|one|the)\s+)?(?:still|static) (?:image|poster|frame|cover|illustration)(?:$|\s+(?:of|about|showing|depicting)\b)/i.test(text);
}
export const staticBrief=text=>clausesOf(cleanBrief(text??'')).some(clause=>staticOutputClause(clause.trim()));
// The timeline, shots and objects in a production brief belong to the
// requested film. Never infer a resize from the output resolution alone.
export function wholeVideoBrief(prompt=''){
  const text=cleanBrief(prompt).split(/[，,。；;\n]/).filter(s=>!/^\s*(?:请\s*)?(?:不要|别|禁止|不得|勿|do not|don't)/i.test(s)).join('，');
  if(/(?:只|仅|单独|局部)\s*(?:改|修改|调整|编辑|精修)|\bonly\s+(?:change|edit|adjust)\b/i.test(text))return false;
  // A reference game reskin describes a production, including its UI sizes.
  if(/(?:参考|参照|沿用|借鉴|按照|仿照|照着)[^。\n]{0,60}(?:玩法|游戏机制|游戏逻辑)/i.test(text)&&
    /(?:UI|界面|美术|皮肤|主题|风格).{0,24}(?:替换|换成|改成|改为|换为|换掉|更换|重做)|(?:替换|改成|换成|更换|换皮|重做).{0,40}(?:UI|界面|美术|皮肤|主题|风格)/i.test(text))return true;
  return /(?:生成|制作|创建|创作|做|设计)[^，]{0,32}(?:视频|广告|影片|整片|短片)|\b(?:generate|create|make|produce)\b[^.，]{0,64}\b(?:video|film|ad)\b/i.test(text)
    ||/(?:制作|生成|创作)/.test(text)&&/\d{2,5}\s*[x×*乘]\s*\d{2,5}/i.test(text)&&/\d\s*(?:秒|分钟|s\b|fps)/i.test(text);
}
export const hypothetical=text=>/(?:假如|假设|试想|会怎样|会怎么样|只预览|what if|suppose|preview only|(?:如果|要是).{0,60}(?:改|换|呢|[?？]))/i.test(cleanBrief(text));
const num=s=>/^\d+$/.test(s)?Number(s):'零一二三四五六七八九十'.indexOf(s==='两'?'二':s);
const terms=/^(?:但(?:是)?|不过|然后|而且|请|就|还是|but\b|then\b)\s*/i;
const negative=/^(?:别再|别|不要再?|不用|禁止|不得|不许|不能有|不允许|去掉|去除|取消|无(?!需)|no\b|without\b|exclude\b|remove\b|(?:don't|do not|never)\s+(?:use|show|include|add))\s*(?:出现|使用|添加|放入|放|再用|the\s+|any\s+)?\s*(.*)/i;
const positive=/^(改为允许|允许|恢复|保留|留下|沿用|allow\b|keep\b|restore\b)\s*(?:the\s+)?(.*)/i;
// Preserve coordinate pairs and function arguments verbatim. A comma
// separates instructions only outside a balanced numeric expression.
function clausesOf(text){
  const out=[],stack=[],paired=new Map();
  const close={'[':']','(':')','（':'）'};
  // Skip only complete pairs. An unfinished expression must not swallow
  // subsequent instructions, even if one of its inner pairs is complete.
  for(let i=0;i<text.length;i++){
    const c=text[i];
    if(close[c])stack.push(i);
    else if(c==='\n')stack.length=0;
    else if(stack.length&&c===close[text[stack.at(-1)]])paired.set(stack.pop(),i);
  }
  let start=0;
  for(let i=0;i<text.length;i++){
    if(paired.has(i)){i=paired.get(i);continue;}
    if(!/[，,。；;！!\n]/.test(text[i])&&!(text[i]==='.'&&(i===text.length-1||/\s/.test(text[i+1]))))continue;
    out.push(text.slice(start,i));
    start=i+1;
  }
  return [...out,text.slice(start)];
}
export function requirements(body,revisions){
  const scene=body.newVideo||!body.selection?.length&&wholeVideoBrief(body.prompt)?undefined:
    body.doc?.manifest.compositions.find(c=>c.id===body.id);
  const records=[],shots=scene?.shots??[],duration=scene?.timing?.duration??scene?.duration;
  const messages=[body.prompt,...revisions];
  if(messages.some(m=>typeof m!=='string'))throw Error('创作要求格式不正确');
  let previousTerm,previousCount;
  messages.forEach((message,turn)=>{
    let shot,afterShot,window,fromLevel;
    const clauses=clausesOf(cleanBrief(message).replace(/(?=第\s*[一二三四五六七八九十\d]+\s*个?镜|\bshot\s*#?\d+)/gi,'，'));
    for(const raw of clauses){
      let text=raw.trim().replace(terms,'');
      const gameplay=gameplayClause(text);
      if(!text||gameplay===undefined&&/^(?:参考|例如|比如|示例|example|reference)/i.test(text))continue;
      const which=text.match(/^(?:第\s*([一二三四五六七八九十]|\d+)\s*个?镜头?|首镜|开场|shot\s*#?(\d+)|first shot)\s*/i);
      if(which){
        shot=num(which[1]??which[2]??'1');afterShot=window=fromLevel=undefined;
        if(!Number.isInteger(shot)||shot<1||shot>2000)throw Error('镜头编号超出范围');
        text=text.slice(which[0].length);
      }
      const later=text.match(/^(后面|之后|后续|接下来|later|afterwards|subsequent shots)\s*/i);
      if(later){afterShot=shot??1;shot=window=fromLevel=undefined;text=text.slice(later[0].length);}
      // A level is a property of a playback segment, not a shot index or
      // frame boundary. Keep it until the event's owning rule is known.
      const level=text.match(/^(?:把|让|改为|改成|这次|\s)*(?:(?:从)?第\s*([一二两三四五六七八九十]|\d+)\s*关(?:卡)?(?:起|开始|以后)|from\s+level\s+(\d+)\b)/i);
      if(level){
        fromLevel=num(level[1]??level[2]);
        shot=afterShot=window=undefined;
      }
      // An event binding is not a layer name or a new time scope.
      const binding=text.match(/^保留\s*([\w:-]+)\s*第\s*\d+\s*帧的原结果/);
      if(binding&&scene?.timing?.events?.some(e=>e.id===binding[1])){
        records.push({id:records.length,source:'user',turn,raw:raw.trim(),field:'brief',value:text,replaces:[]});
        continue;
      }
      const event=text.match(/^事件\s*([\w:-]+)\s*时/);
      if(event){text=text.slice(event[0].length).trim();shot=afterShot=window=fromLevel=undefined;}
      // Ranges need a frame unit. Bare number pairs may be file names,
      // dates, model numbers, prices or durations in an unrelated unit.
      const ranges=text.matchAll(/(?:\bframes?\s*|第\s*)?(\d+)\s*帧?\s*(?:到|至|[-–~]|to)\s*第?\s*(\d+)\s*帧?/gi);
      const span=Array.from(ranges).find(([label])=>/帧|frames?/i.test(label))??text.match(/第\s*(\d+)\s*帧/);
      if(span){
        window={from:Number(span[1]),to:Number(span[2]??span[1])+1};
        shot=afterShot=undefined;
        if(!Number.isSafeInteger(window.to)||window.from>=window.to)throw Error('帧区间无效，请核对起止帧 · '+span[0].trim());
        text=text.replace(span[0],'').trim();
      }
      if(!text)continue;
      const last=/最后一次|最后一回|last (?:time|event|merge)/i.test(text);
      const range=window??(shot&&shots[shot-1]?{from:shots[shot-1].from,to:shots[shot-1].to}:
        afterShot&&shots[afterShot-1]&&shots.length>afterShot?{from:shots[afterShot-1].to,to:duration}:undefined);
      const words=new Set(text.match(/[a-zA-Z][\w:-]*/g));
      const target=scene?.objects?.find(n=>words.has(n.id))?.id??(body.selection?.length===1?body.selection[0]:undefined);
      function add(field,value,object=target){
        if(records.length>=512)throw Error('要求超过 512 项，请分段调整');
        const replaces=records.filter(r=>field!=='brief'&&r.field===field&&r.object===object&&(!shot||!r.shot||r.shot===shot)&&
          (!range||!r.range||r.range.to>range.from&&range.to>r.range.from)).map(r=>r.id);
        const scoped=fromLevel!=null&&['sources','sameTeam','attractTeam'].includes(field);
        if(scoped&&(!Number.isSafeInteger(fromLevel)||fromLevel<1))throw Error('起始关卡无效');
        records.push({id:records.length,source:'user',turn,raw:raw.trim(),shot,afterShot,range,...(scoped?{fromLevel}:{}),
          ...(event?{event:event[1]}:{}),object,field,value,last,replaces});
      }
      if(gameplay!==undefined){
        add('gameplay',gameplay);
        // Negated prose can still carry an independent exclusion. Keep
        // the original ban/allow handling below in addition to this row.
        if(/^(?:参考|reference)/i.test(text))continue;
      }
      const ban=text.match(negative),allow=text.match(positive);
      if(ban||allow){
        const subject=ban?.[1]??allow[2];
        if(allow&&/^(?:原来|原有|之前)的?轨道$/.test(subject)){
          add('tracks','keep');
          continue;
        }
        // A layering requirement is not the name of a missing visual object.
        if(allow&&/^(?:独立可编辑图层|图层可编辑性|分层可编辑性)$/.test(subject)&&
          !scene?.objects?.some(o=>o.name===subject||o.id===subject)){
          add('brief',text);
          continue;
        }
        if(allow&&/^(?:来源和新对象|原有?玩法|旧玩法|原结局|其他(?:对象|属性|手调))$/.test(subject)){
          add('brief',text);
          continue;
        }
        for(const term of (subject||previousTerm||'').split(/、|以及|和|\s+and\s+/i)){
          let key=term.replace(/(?:再)?出现$| anymore$| again$/i,'').trim()||previousTerm;
          if(!key)continue;
          // Keep the subject binding and the full raw requirement separately.
          // A literal existing layer name takes precedence over this suffix.
          if(allow&&/^(保留|留下|恢复)$/.test(allow[1])&&
             !scene?.objects?.some(o=>o.name===key||o.id===key))
            key=key.replace(/^(?:上次|原来|之前|原有)的/,'').replace(/^(.+?)的(?:独立|单独|分层)(?:编辑能力|可编辑性)$/,'$1');
          if(allow&&/^(保留|留下|恢复)$/.test(allow[1])&&!scene?.objects?.some(o=>o.id===key||o.name===key)&&
            /风格|氛围|感觉|关系|节奏|质感|语气|调性|构图|排版|布局|比例|style|mood|tone/i.test(key)){
            add('brief',text);continue;
          }
          add('presence',ban?'exclude':/^允许|改为允许|allow/i.test(allow[1])?'allow':'keep',key);
          previousTerm=key;
        }
        continue;
      }
      const quantity=text.replace(/(?:最后|这)一(?:次|回)/g,'').split(/(?:改为|改成|改|还是)/).at(-1);
      const count=[...quantity.matchAll(/(\d+|[一二两三四五六七八九十])\s*(?:个|颗|块|枚|件|只)?\s*(?:同色)?[^\d一二两三四五六七八九十，,。；;\s]{0,14}?(?=融合|合并|飞进|参与|merge|combine|例外|$)/giu)].at(-1);
      const amount=count?num(count[1]??count[2]):undefined;
      const contextual=/改|还是/.test(raw)&&/^\s*(?:\d+|[一二两三四五六七八九十])\s*\p{L}+\s*$/u.test(quantity)&&
        !/尺寸|宽度|高度|像素|时长|位置|秒|帧率/.test(text)&&
        (messages.some(m=>/最后一(?:次|回).{0,6}例外/.test(m))||scene?.timing?.events?.some(e=>e.sources));
      const participation=count&&(/融合|合并|飞进|参与|merge|combine|例外/i.test(text)||contextual);
      if(participation){
        add('sources',amount);
        previousCount=amount;
      }else if(last&&/例外|except/i.test(text)){
        const earlier=records.findLast(r=>r.field==='sources'&&r.value!==previousCount);
        add('sources',earlier?.value??null);
      }
      if(/只吸引?同色|同色.*吸引/.test(text))add('attractTeam',true);
      if(/同色.*(?:融合|合并)|same[- ](?:colour|color|team)/i.test(text))add('sameTeam',true);
      const property=[[/放大|缩小|大小|尺寸|宽度|高度|宽高|调大|调小|size|larger|smaller/i,'size'],[/颜色|变色|color/i,'color'],
        [/位置|移动|position/i,'pivot'],[/特效|效果|更爽|feedback|effects?/i,'effects'],[/关键帧|运动|轨迹|motion/i,'keys']];
      const fields=property.filter(([re])=>re.test(text));
      for(const [,field] of fields)add(field,text);
      if(!fields.length&&!participation&&!last&&!gameplay)add('brief',text);
    }
  });
  return records;
}

export function applies(record,{frame,shot,last,level}={}){
  if(record.fromLevel!=null&&!(level>=record.fromLevel))return false;
  if(record.last&&!last)return false;
  if(record.range&&frame!=null&&(frame<record.range.from||frame>=record.range.to))return false;
  if(record.range&&frame!=null&&shot==null)return true;
  if(record.shot)return record.shot===shot;
  if(record.afterShot)return shot>record.afterShot;
  return !record.range||frame!=null;
}
export function requirementAt(rows,field,where={},object){
  return rows.findLast(r=>r.field===field&&(!r.object||r.object===object)&&applies(r,where));
}

export function imageRequest(prompt=''){
  const text=cleanBrief(prompt);
  return !/视频|动画|镜头|video|animation|不要生成|只分析|如何|怎么|能否|是否|为什么|[?？]|提示词|prompt|how to/i.test(text)&&
    /(?:生成|画|绘制|创建|输出|制作|做)(?:一张|一幅|个|一组|几张)?[^，。！？\n]{0,32}(?:图片|图像|插画|海报|效果图|概念图|参考图|张图|图$)|(?:generate|draw|create) .{0,32}\b(?:image|picture|illustration|poster)\b/i.test(text);
}

// Only a named output or a standalone size clause can override the canvas.
// Never take a layer's dimensions, a quoted caption or a reference filename.
export function canvasRequest(prompt='',selected=false){
  const text=cleanBrief(prompt).normalize('NFKC').trim()
    .replace(/(?:宽度?|width)\s*[:为]?\s*(\d+)\s*(?:px|像素)?\s*,?\s*(?:高度?|height)\s*[:为]?\s*(\d+)/gi,'$1×$2');
  const clauses=text.split(/[,。;!\n]/).map(s=>s.trim()).filter(Boolean);
  let result;
  for(const clause of clauses){
    if(/不要|不用|别改|不改|保持|禁止|能否|如何|怎么|[?？]|do not|don't/i.test(clause))continue;
    const match=clause.match(/(\d{2,5})\s*(?:px\s*)?[x×*乘]\s*(\d{2,5})(?!\d)|(?<!\d)(9:16|16:9|1:1)(?!\d)/i);
    if(!match)continue;
    const prefix=clause.slice(0,match.index).trim();
    const named=/(?:画布|画幅|分辨率|成片|输出|合成|视频|canvas|resolution|output)/i.test(prefix);
    const rest=prefix.replace(/合成|请|帮我|给我|麻烦|我想|我要|需要|仅|只|直接|现在|当前|把|将|的|为|成|到|修改|更改|设置|调整|改|换|设|调|使用|用|画布|画幅|分辨率|成片|输出|合成|视频|尺寸|大小|宽高|比例|横屏|竖屏|[:\s]|\b(?:please|set|change|resize|the|canvas|size|resolution|output|to)\b/gi,'');
    if(/(?:参考|素材|原始|原图|源视频|输入|图层|按钮|图标|图片|标题|文字|logo)/i.test(prefix)&&!/输出|画布|成片/.test(prefix))continue;
    if(rest&&(!named||!/(?:画布|画幅|分辨率|成片|输出|合成|视频|canvas|resolution|output)(?:尺寸|大小|宽高|比例|分辨率|的|改|成|调|整|设|置|为|到|[:\s])*$/i.test(prefix)))continue;
    if(!named&&(selected||!prefix&&clauses.length>1))continue;
    const suffix=clause.slice(match.index+match[0].length).trim();
    if(/^\s*\.(?:png|jpg|mp4|mov|webp)/i.test(suffix))continue;
    const [width,height]=match[3]?({'9:16':[1080,1920],'16:9':[1920,1080],'1:1':[1080,1080]})[match[3]]:[+match[1],+match[2]];
    result={width,height,only:!rest&&clauses.length===1&&!/@【/.test(prompt)&&/^(?:px|像素|即可|就行|吧|。|\s)*$/i.test(suffix)};
  }
  return result;
}
