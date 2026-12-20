import {cleanBrief} from './src/creation-requirements.mjs';
import {score} from './src/sound.mjs';

// Use only the project audio already allowed by creation-scope. Unclassified
// recordings (especially speech) are never guessed to be backing music.
export function soundtrack(brief,files,settings){
  brief=cleanBrief(brief).replace(/(?:不要|不用|取消|解除|关闭)\s*(?:静音|无声)|\bnot silent\b/gi,' ');
  const silent=/静音|无声|(?:不要|不用|不加|关闭|无|去掉)(?:任何)?(?:声音|音频)|纯画面|\bsilent\b|no (?:audio|sound\b(?!\s+effects?\b))/i.test(brief);
  const voiceOnly=/(?:只(?:要|用|保留|留)|仅(?:要|保留|用)?)\s*(?:人声|旁白|对白|配音)|\b(?:voiceover|narration|dialogue) only\b/i.test(brief);
  const music=!silent&&!voiceOnly&&!/(?:不要|不加|不用|无|关闭|去掉|no)\s*(?:背景音乐|音乐|配乐|bgm|(?:background )?music)|只要音效|(?:sound effects|sfx) only/i.test(brief);
  const effects=!silent&&!voiceOnly&&!/(?:不要|不加|不用|无|关闭|去掉|no)\s*(?:音效|sfx|sound effects?)|只要(?:音乐|配乐|bgm)|music only/i.test(brief);
  const original=/原创|从零|自行生成|不复用|from scratch/i.test(brief);
  const library=files.filter(f=>f.kind==='audio'&&!f.reference&&(f.required||!original));
  const pick=re=>library.find(f=>re.test([f.label,f.name,f.usage,f.tags].join(' ')));
  // A generated WAV is a single stem, not the complete mix.
  const bed=library.find(f=>(f.required||!/^VB-music-[0-9a-f]{24}\.wav$/i.test(f.name))&&
    /配乐|背景音乐|bgm|music|arcade|dream/i.test([f.label,f.name,f.usage,f.tags].join(' ')));
  const game=/游戏|闯关|合成球|街机|战斗|game|arcade/i.test(brief);
  const recipe=score(game?'arcade':'dream');
  recipe.seconds=Math.min(settings.seconds,60);
  // A very short cut can end before a percussion voice's first note.
  recipe.tracks=recipe.tracks.filter(t=>t.notes.some(([at])=>at*60/recipe.bpm<recipe.seconds));
  recipe.gain=.65;
  return {silent,music,effects,bed,recipe,pick};
}

// Complete only missing roles on the first full video. Preserve explicit
// composition, event targets, timing and existing links.
export function completeSound(program,config,recovered){
  if(!Array.isArray(program?.objects))return program;
  const {silent,music,effects,bed,recipe,pick}=soundtrack(config.brief,config.files,config.settings);
  const objects=program.objects.slice();
  const audio=objects.filter(n=>n?.kind==='audio'||n?.audio||['Music','AgentSfx'].includes(n?.component));
  const effect=n=>n.sound?n.sound.kind==='sfx':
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
  if(audio.some(n=>silent||(!speech(n)&&(effect(n)?!effects:!music))))throw Error('请移除用户明确禁止的音轨并保留其他声音');
  if(music&&!audio.some(n=>!effect(n)&&!speech(n))){
    objects.push({id:unique('vb-bed'),name:'背景音乐',kind:'audio',props:{loop:true},
      ...(bed?{path:bed.path}:{sound:recipe})});
  }
  if(effects&&!audio.some(effect)){
    const events=Array.isArray(program.simulation?.events)?program.simulation.events:[];
    const candidates=events.filter(e=>Number.isInteger(e?.f)).map(e=>({from:e.f,id:e.result,tag:e.id,event:e}));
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
      for(const n of objects)if(n?.id&&n.kind!=='audio'&&!n.audio&&
        (n.animation?.enter||n.motion||n.keys?.length>1))candidates.push({from:n.from??0,id:n.id,tag:n.name??n.id});
    }
    let last=-Infinity,count=0;
    for(const {from,id,tag,event} of candidates.sort((a,b)=>a.from-b.from)){
      if(!Number.isInteger(from)||from-last<config.settings.fps*.35||count>=12)continue;
      const index=objects.findIndex(n=>n?.id===id&&id&&!n.repeat);
      const owner=objects[index];
      const reward=/奖励|胜利|升级|win|reward|level/i.test(tag);
      const hit=/合成|碰撞|hit|merge|impact/i.test(tag);
      const pickup=/金币|收集|coin|collect/i.test(tag);
      const local=pick(pickup?/金币|coin|collect/i:reward?/奖励|升级|reward/i:hit?/冲击|碰撞|impact/i:/轻触|弹出|点击|pop|tap|click/i);
      const tone=reward?'reward':hit?'impact':pickup?'coin':'sweep';
      const fx={id:unique('vb-cue'),kind:'audio',name:'动作音效 '+(++count),from,
        ...(local?{path:local.path,to:Math.min(Math.round(config.settings.fps*config.settings.seconds),from+Math.ceil((local.duration||.5)*config.settings.fps))}:
          {sound:{...score(tone),gain:.55}})};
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
      objects.push(fx);
      last=from;
    }
  }
  const result={...program,objects};
  delete result.soundtrack;
  return result;
}
