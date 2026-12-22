import {cleanBrief} from './src/creation-requirements.mjs';
import {casualAd} from './src/game-creative.mjs';
import {replay} from './src/rule-engine.mjs';
import {resolveEvents} from './src/track-events.mjs';
import {score} from './src/sound.mjs';

const audioTerms='(?:背景音乐|音乐|配乐|BGM|soundtrack|music|音效|SFX|sound effects?|audio)';
const musicTerms='(?:背景音乐|音乐|配乐|BGM|soundtrack|music)';
const negativeAudio=new RegExp('(?:不要|不用|不需要|不加|无需|禁止|取消|关闭|去掉|移除|无|without|no|remove)\\s*(?:自动\\s*)?'+audioTerms,'i');
const positiveAudio=new RegExp('(?:需要|请|要|加(?:上)?|添加|加入|带上|使用|保留|包含|配|include|add|with|need|want)\\s*'+audioTerms,'i');
export function explicitAudioRequest(brief=''){
  const text=String(brief??'').normalize('NFKC');
  const stripped=text.replace(new RegExp('(?:不要|不用|不需要|不加|无需|禁止|取消|关闭|去掉|移除|无|without|no|remove)\\s*(?:自动\\s*)?'+audioTerms,'gi'),' ');
  return positiveAudio.test(stripped)||new RegExp('(?:背景音乐|音乐|配乐|BGM|soundtrack|music|音效|SFX|sound effects?)','i').test(stripped)&&!negativeAudio.test(text);
}
export function explicitMusicRequest(brief=''){
  const text=String(brief??'').normalize('NFKC');
  const stripped=text.replace(new RegExp('(?:不要|不用|不需要|不加|无需|禁止|取消|关闭|去掉|移除|无|without|no|remove)\\s*(?:自动\\s*)?'+musicTerms,'gi'),' ');
  return new RegExp('(?:需要|请|要|加(?:上)?|添加|加入|带上|使用|保留|包含|配|include|add|with|need|want)\\s*'+musicTerms,'i').test(stripped)||
    new RegExp(musicTerms,'i').test(stripped)&&!new RegExp('(?:不要|不用|不需要|不加|无需|禁止|取消|关闭|去掉|移除|无|without|no|remove)\\s*(?:自动\\s*)?'+musicTerms,'i').test(text);
}

export function allAudioDisabled(brief=''){
  const text=cleanBrief(brief??'').normalize('NFKC');
  if(/(?:全程|整片|全片|完全|始终|一直)\s*(?:静音|无声)|(?:纯画面|全无声)|\b(?:silent|mute|no audio)\b/i.test(text))return true;
  if(/(?:不要|不用|不需要|不加|关闭|去掉|取消|禁用|无|without|no|remove)\s*(?:任何|全部|所有)?(?:声音|音频|audio|sound\b(?!\s+effects?\b))/i.test(text))return true;
  const noMusic=/(?:不要|不用|不需要|不加|关闭|去掉|取消|禁用|无|without|no|remove)\s*(?:背景音乐|音乐|配乐|bgm|(?:background )?music)/i.test(text);
  const noEffects=/(?:不要|不用|不需要|不加|关闭|去掉|取消|禁用|无|without|no|remove)\s*(?:音效|sfx|sound effects?)/i.test(text);
  return noMusic&&noEffects;
}

// Every video receives an editable audio bed by default. The brief decides
// which roles are useful, while explicit mute or a deliberately authored
// soundtrack still takes precedence.
export function automaticSound(program,brief='',enabled=undefined){
  const choice=program?.soundtrack;
  const disabled=allAudioDisabled(brief);
  if(disabled)return false;
  if(enabled===false)return false;
  // An authored declaration only suppresses orchestration when it contains a
  // real audio layer. An empty declaration otherwise creates a silent result.
  const hasAudio=Array.isArray(program?.objects)&&program.objects.some(n=>n?.kind==='audio'||n?.audio||['Music','AgentSfx'].includes(n?.component));
  if(choice==='authored')return hasAudio?false:true;
  if(choice===false)return false;
  if(choice&&typeof choice==='object'&&choice.music===false&&choice.effects===false&&choice.voice===false)return false;
  if(choice==='auto'||choice===true||choice?.music===true||choice?.effects===true)return true;
  if(Array.isArray(program?.resourcePlan)&&program.resourcePlan.some(r=>r?.kind==='audio'&&Number.isInteger(r.frame)))return true;
  return enabled===true||enabled===undefined||/(?:^|[，。！,\s])(?:请|需要|帮我)?自动(?:配乐|配音效|补声|补齐声音)|\bauto[ -]?sound\b/i.test(brief);
}

// Explicit time ranges take precedence over whole-film defaults. For more
// complex timing the author supplies actual tracks and sets soundtrack:authored.
export function soundPlan(brief,settings){
  const text=cleanBrief(brief??'').normalize('NFKC');
  const intro=/(?:开头|前|片头|起始)\s*(半段|一半|[\d.]+\s*(?:秒|s))\s*(?:保持|为|用)?(?:静音|无声|不要声音|不要音频)/i;
  const match=intro.exec(text);
  const seconds=match?(/半/.test(match[1])?settings.seconds/2:parseFloat(match[1])):0;
  const start=Math.min(Math.round(settings.fps*settings.seconds),Math.round(seconds*settings.fps));
  const last=/(?:只|仅).{0,8}(?:最后|末次).{0,18}(?:音效|效果声|有声|出声|sfx)|(?:音效|效果声|sfx).{0,8}(?:只|仅).{0,8}(?:最后|末次)/i.test(text);
  const selective=last||/(?:不要|无需|不用).{0,4}(?:每次|每个|全部|所有).{0,10}(?:音效|声音)|(?:只|仅)在.{1,24}(?:音效|效果声)/.test(text);
  const sync=/逐次|每次|逐个|每个动作|卡点|每拍|每一次|every (?:action|hit|beat)/i.test(text)&&!selective;
  return {start,last,selective,sync,text:text.replace(intro,' ')};
}
export function selectedCues(rows,plan){
  const available=rows.filter(r=>r.from>=plan.start);
  if(!plan.last)return available;
  const action=[/消除|清除|match|clear|triple/i,/融合|合成|merge/i,/点击|点按|tap|click/i,/落地|land/i,/爆炸|爆破|blast/i]
    .find(re=>re.test(plan.text.split(/最后|末次/).at(-1)));
  const matches=action?available.filter(r=>action.test(r.tag??'')):[];
  return (matches.length?matches:available).slice(-1);
}

// Use only the project audio already allowed by creation-scope. Unclassified
// recordings (especially speech) are never guessed to be backing music.
export function soundtrack(brief,files,settings,ad=casualAd(brief)){
  brief=soundPlan(brief,settings).text;
  brief=cleanBrief(brief)
    .replace(/(?:在)?(?:静音|无声)(?:的)?(?:模式|状态|条件|环境)?(?:下|时|也|仍|依然)|(?:静音|无声)(?:观看|播放)(?:也|仍|依然)|(?:should work|readable|understandable) (?:on mute|without sound)/gi,' ')
    .replace(/(?:不要|不用|不加|去掉|关闭|不需要|无需|禁用|无|no |without )\s*(?:背景音乐|音乐|配乐|bgm|music|音效|sfx|sound effects?)\s*(?:和|及|与|、|or|and|&|\/)\s*(?:背景音乐|音乐|配乐|bgm|music|音效|sfx|sound effects?)/gi,' 不要BGM 不要音效 ')
    .replace(/(?:不要|不用|不加|关闭|去掉)\s*(音效|BGM|配乐|音乐)\s*[，,]\s*(音效|BGM|配乐|音乐)(?=\s*(?:$|[，,。！]))/gi,'不要$1 不要$2')
    .replace(/(?:不需要|取消|禁用|移除|别加|无需|without |remove )\s*(?=声音|音乐|背景音乐|音效|配乐|BGM|audio|music|sfx|sound)/gi,'不要')
    .replace(/(?:只保留|仅保留|只用|仅用|只留)(?=音效|背景音乐|音乐|配乐|BGM)/gi,'只要')
    .replace(/只要背景音乐/g,'只要音乐')
    .replace(/不要(?:audio|sound(?! effects?))/gi,'无声');
  brief=cleanBrief(brief).replace(/(?:不要|不用|取消|解除|关闭)\s*(?:静音|无声)|\bnot silent\b/gi,' ');
  const silent=/静音|无声|(?:不要|不用|不加|关闭|无|去掉)(?:任何)?(?:声音|音频)|纯画面|\bsilent\b|no (?:audio|sound\b(?!\s+effects?\b))/i.test(brief);
  const voiceOnly=/(?:只(?:要|用|保留|留)|仅(?:要|保留|用)?)\s*(?:人声|旁白|对白|配音)|\b(?:voiceover|narration|dialogue) only\b/i.test(brief);
  const music=!silent&&!voiceOnly&&!/(?:不要|不加|不用|无|关闭|去掉|no)\s*(?:背景音乐|音乐|配乐|bgm|(?:background )?music)|只要音效|(?:sound effects|sfx) only/i.test(brief);
  const effects=!silent&&!voiceOnly&&!/(?:不要|不加|不用|无|关闭|去掉|no)\s*(?:音效|sfx|sound effects?)|只要(?:音乐|配乐|bgm)|music only/i.test(brief);
  const original=/原创|从零|自行生成|不复用|from scratch/i.test(brief);
  const library=files.filter(f=>f.kind==='audio'&&!f.reference&&(f.required||!original));
  const pick=(re,required=false)=>library.find(f=>(!required||f.required)&&re.test([f.label,f.name,f.usage,f.tags].join(' ')));
  // A generated WAV is a single stem, not the complete mix.
  const bed=library.find(f=>(!ad||f.required)&&(f.required||!/^VB-music-[0-9a-f]{24}\.wav$/i.test(f.name))&&
    /配乐|背景音乐|bgm|music|arcade|dream/i.test([f.label,f.name,f.usage,f.tags].join(' ')));
  const game=ad||/游戏|闯关|合成球|街机|战斗|game|arcade/i.test(brief);
  const calm=ad&&/收纳|整理|解压|舒缓|安静|relax|calm/i.test(brief);
  const recipe=score(game&&!calm?'arcade':'dream');
  recipe.seconds=Math.min(settings.seconds,60);
  // A very short cut can end before a percussion voice's first note.
  recipe.tracks=recipe.tracks.filter(t=>t.notes.some(([at])=>at*60/recipe.bpm<recipe.seconds));
  recipe.gain=.65;
  return {silent,music,effects,bed,recipe,pick};
}

// Keep the original music loop. Give accents their own full-length phrase
// so a hit at 17s doesn't also sound at 2s in a 15s music loop.
function accentScore(recipe,frames,fps){
  const {bpm,seconds}=recipe;
  const accents=new Map();
  for(const frame of frames){
    const at=frame/fps*bpm/60;
    if(at<seconds*bpm/60)accents.set(at,[at,.18,57,.36,36]);
  }
  if(!accents.size)return;
  const length=Math.max(.25,seconds*bpm/60);
  if(length>recipe.beats){
    for(const track of recipe.tracks){
      const phrase=track.notes.slice();
      for(let start=recipe.beats;start<length;start+=recipe.beats){
        for(const [at,...note] of phrase)if(start+at<length)track.notes.push([start+at,...note]);
      }
    }
    recipe.beats=length;
  }
  recipe.tracks.push({wave:'sine',notes:[...accents.values()]});
}

// Keep long-form hits at absolute times. A looping bed cannot carry
// non-repeating accents. Render independent, editable percussion phrases.
function accentPhrases(objects,frames,fps,duration,unique){
  const phrases=new Map();
  for(const f of frames){
    const from=Math.floor(f/(fps*60))*fps*60;
    if(!phrases.has(from))phrases.set(from,[]);
    phrases.get(from).push([(f-from)*2/fps,.18,57,.36,36]);
  }
  for(const [from,notes] of phrases){
    const to=Math.min(duration,from+60*fps),seconds=(to-from)/fps;
    objects.push({id:unique('vb-accent'),kind:'audio',name:'配乐重音',from,to,
      sound:{kind:'music',seconds,bpm:120,beats:Math.max(.25,seconds*2),gain:.65,tracks:[{wave:'sine',notes}]}});
  }
}

// Preserve the authored melody, instruments and tempo. For a full-span
// editable ad score only, orchestrate missing action accents in a separate
// percussion voice. Never touch supplied media, trims or explicit short cues.
function syncScore(objects,frames,fps,duration,unique){
  const music=objects.filter(n=>n?.sound?.kind==='music');
  if(!frames.size||music.length!==1)return;
  const row=music[0],s=row.sound,bpm=s.bpm??120;
  const seconds=duration/fps;
  if((row.from??0)!==0||(row.to??duration)!==duration||row.props?.trimBefore||
    row.props?.loop===false||row.keys||row.motion||s.seconds!=null&&s.seconds!==Math.min(seconds,60)||
    !Number.isFinite(s.beats)||s.beats<.25||s.beats>512||!Number.isFinite(bpm)||bpm<40||bpm>240||
    !Array.isArray(s.tracks)||s.tracks.some(t=>!Array.isArray(t?.notes)))return;
  const onsets=new Set();
  for(const t of s.tracks)for(const [at,,,gain=.3] of t.notes)
    if(gain>0)onsets.add(Math.round(at*60*fps/bpm));
  const missing=[...frames].filter(f=>f>=0&&f<duration&&![f-1,f,f+1].some(k=>onsets.has(k)));
  if(!missing.length)return;
  if(seconds>60)return accentPhrases(objects,missing,fps,duration,unique);
  const length=seconds*bpm/60;
  const cycles=Math.ceil(length/s.beats);
  if(s.tracks.some(t=>t.notes.length*cycles>8192))return;
  const recipe={...structuredClone(s),bpm,seconds};
  accentScore(recipe,missing,fps);
  objects[objects.indexOf(row)]={...row,sound:recipe};
}

// Complete only missing roles on the first full video. Preserve explicit
// composition, event targets, timing and existing links.
export function completeSound(program,config,recovered){
  if(!Array.isArray(program?.objects))return program;
  const ad=config.casualAd??casualAd(config.brief);
  const explicit=explicitMusicRequest(config.brief);
  const {fps,seconds}=config.settings;
  const duration=Math.round(fps*seconds);
  const {silent,music,effects,bed,recipe,pick}=soundtrack(config.brief,config.files,config.settings,ad);
  const plan=soundPlan(config.brief,config.settings);
  const objects=program.objects.slice();
  const audio=objects.filter(n=>n?.kind==='audio'||n?.audio||['Music','AgentSfx'].includes(n?.component));
  const preserveAuthored=(program.soundtrack==='authored'&&audio.length>0)||program.soundtrack===false;
  const events=Array.isArray(program.simulation?.events)?program.simulation.events:[];
  const triggered=program.playback?replay(program.playback,duration,{cache:config.replayCache})
    .flatMap(run=>run.world.events):[];
  const targets=new Set([...events,...triggered,...(program.events??[])].flatMap(e=>e?.targets??[]));
  const triggerFrames=new Map(triggered.flatMap(e=>e.targets.map(id=>[id,e.f])));
  const effect=n=>n.sound?n.sound.kind==='sfx':
    targets.has(n.id)||n.sync==='action'||n.role==='effect'||/音效|\bsfx\b/i.test(n.name)||
    n.component==='AgentSfx'||n.role==='sfx'||(n.anchor&&n.component!=='Music'&&!n.props?.loop);
  const ids=new Set(objects.map(n=>n?.id));
  function unique(base){
    let id=base;
    for(let i=2;ids.has(id);i++)id=base+'-'+i;
    ids.add(id);
    return id;
  }
  const speech=n=>/^(?:voice|voiceover|narration|dialogue|人声|旁白|配音|对白)$/i.test(n.role)||
    !n.role&&!n.sound&&/旁白|配音|对白|人声|narration|voice[ -]?over|dialogue/i.test([n.name,n.path].join(' '));
  if(!preserveAuthored&&audio.some(n=>silent||(!speech(n)&&(effect(n)?!effects:!music))))throw Error('请移除用户明确禁止的音轨并保留其他声音');
  if(!preserveAuthored&&audio.some(n=>!speech(n)&&(!n.keys?.length&&!n.motion&&(n.volume===0||n.opacity===0)||n.sound?.gain===0||
    n.sound?.tracks?.every(t=>t.notes?.every(note=>note[3]===0)))))
    throw Error('默认音频不能使用全静音占位，请提供可播放的声音');
  if(audio.some(n=>n.component==='Music')&&audio.some(n=>n.component==='AgentSfx')&&!explicit)return program;
  if((preserveAuthored&&!explicit)||plan.start>=duration)return program;
  const addBed=music&&program.soundtrack?.music!==false&&!audio.some(n=>!effect(n)&&!speech(n));
  if(addBed){
    objects.push({id:unique('vb-bed'),name:'背景音乐',kind:'audio',...(plan.start?{from:plan.start}:{}),props:{loop:true},
      ...(bed?{path:bed.path}:{sound:recipe})});
  }
  const existing=audio.filter(n=>effect(n)&&(!ad||!speech(n)));
  if(ad?effects||music&&!bed:effects&&!existing.length){
    const resolved=resolveEvents(events,duration);
    const candidates=resolved.map((e,i)=>({from:e?.f,id:e?.result,tag:ad?e.name??e.id:e?.id,event:events[i]}))
      .filter(e=>Number.isInteger(e.from));
    for(const e of triggered)candidates.push({from:e.f,tag:e.id});
    for(const e of program.events??[])if(Number.isInteger(e.base))candidates.push({from:e.base,tag:e.name??e.id});
    if(!candidates.length)for(const row of existing)candidates.push({from:row.from??0,tag:row.name});
    // A checked scene already has expanded instances and absolute keys.
    // Place independent cues at the first visible change without rewriting
    // the reviewed visual objects or binding to a template ID.
    if(!candidates.length&&recovered){
      for(const row of recovered.objects){
        if(row.audio||!row.keys?.length)continue;
        const first=row.keys[0];
        const key=row.keys.find(k=>['x','y','scale','opacity'].some(p=>k[p]!==first[p]));
        if(key)candidates.push({from:key.f,tag:row.name});
      }
    }
    if(!candidates.length){
      for(const n of objects)if(n?.id&&n.kind!=='audio'&&!n.audio&&!audio.includes(n)&&
        (n.animation?.enter||n.motion||n.keys?.length>1||n.from>0)){
        const landing=ad&&Array.isArray(n.keys)&&n.keys.length>1?n.keys.at(-1)?.f:undefined;
        candidates.push({from:landing??n.from??0,id:n.id,tag:n.name??n.id});
      }
    }
    if(!candidates.some(e=>Number.isInteger(e.from))&&objects.some(n=>n?.kind!=='audio'&&!n?.audio))candidates.push({from:0,tag:'开场'});
    const covered=new Set(existing.map(n=>triggerFrames.get(n.id)??n.from??0));
    const accents=new Set([...covered].filter(Number.isInteger));
    let last=-Infinity,count=0;
    const ordered=selectedCues(candidates.sort((a,b)=>a.from-b.from),plan);
    if(plan.selective&&!plan.last||program.soundtrack?.effects===false)ordered.length=0;
    if(!plan.sync&&!plan.last&&program.soundtrack!=='auto'&&Array.isArray(program.resourcePlan)){
      const frames=new Set(program.resourcePlan.filter(r=>r?.kind==='audio').map(r=>r.frame));
      if(frames.size)for(let i=ordered.length-1;i>=0;i--)if(!frames.has(ordered[i].from))ordered.splice(i,1);
    }
    if(existing.length&&!plan.sync&&!plan.last&&program.soundtrack!=='auto')ordered.length=0;
    for(const [pos,{from,id,tag,event}] of ordered.entries()){
      if(!Number.isInteger(from)||from<0||from>=duration)continue;
      if(covered.has(from))continue;
      covered.add(from);
      accents.add(from);
      if(!effects){last=from;count++;continue;}
      // Ad timelines may intentionally contain a dense action sequence. Keep
      // every declared ad event for beat-sync requests. Generic videos still
      // receive a modest throttle when a visual cue has no event record.
      if(!ad&&!event&&from-last<fps*.35)continue;
      const dense=Math.min(from-last,(ordered[pos+1]?.from??Infinity)-from)<fps*.09;
      const index=objects.findIndex(n=>n?.id===id&&id&&!n.repeat);
      const owner=objects[index];
      const reward=/奖励|胜利|升级|win|reward|level/i.test(tag);
      const hit=/合成|碰撞|hit|merge|impact/i.test(tag)||ad&&/接触|落地|contact|fusion|drop/i.test(tag);
      const pickup=/金币|收集|coin|collect/i.test(tag)||ad&&/吸附|消除|归位|clear|match|snap/i.test(tag);
      const local=pick(pickup?/金币|coin|collect/i:reward?/奖励|升级|reward/i:hit?/冲击|碰撞|impact/i:/轻触|弹出|点击|pop|tap|click/i,ad||!!config.onCue);
      const tone=reward?'reward':hit?'impact':pickup?'coin':'sweep';
      const cue=local?null:score(tone);
      if(ad&&cue&&tone==='sweep')cue.tracks[0].attack=.006;
      const fx={id:unique('vb-cue'),kind:'audio',name:'动作音效 '+(++count),from,role:'sfx',
        ...(local?{path:local.path,to:Math.min(Math.round(config.settings.fps*config.settings.seconds),from+Math.ceil((local.duration||.5)*config.settings.fps))}:
          {sound:{...cue,gain:dense?.28:.55}})};
      if(owner&&!recovered){
        const link=owner.link??owner.id;
        objects[index]={...owner,link};
        Object.assign(fx,{anchor:id,link,related:true,sync:'action',parentId:owner.parentId});
      }
      if(event){
        const index=events.indexOf(event);
        const linked=[...program.simulation.events];
        linked[index]={...event,targets:[...(event.targets??[]),fx.id]};
        program={...program,simulation:{...program.simulation,events:linked}};
      }
      if(cue)config.onCue?.({target:fx.id,kind:'audio',frame:from,query:String(tag??'').slice(0,96)});
      objects.push(fx);
      last=from;
    }
    if(addBed&&!plan.start){
      if(seconds>60)accentPhrases(objects,accents,fps,duration,unique);
      else if(bed)accentPhrases(objects,accents,fps,duration,unique);
      else accentScore(recipe,accents,fps);
    }else if(music&&!addBed){
      const authoredMusic=objects.filter(n=>n?.sound?.kind==='music');
      if(plan.sync||program.soundtrack==='auto'||authoredMusic.length)syncScore(objects,accents,fps,duration,unique);
      else if(accents.size)accentPhrases(objects,accents,fps,duration,unique);
    }
  }
  const result={...program,objects};
  if(result.soundtrack===true)result.soundtrack='auto';
  return result;
}
