import {score} from './src/sound.mjs';

// Use only the project audio already allowed by creation-scope. Unclassified
// recordings (especially speech) are never guessed to be backing music.
export function soundtrack(brief,files,settings){
  const silent=/静音|无声|不要声音|无音频|纯画面|silent|no audio/i.test(brief);
  const music=!silent&&!/(?:不要|不加|不用|无|关闭|去掉|no)\s*(?:背景音乐|音乐|配乐|bgm|music)|只要音效/i.test(brief);
  const effects=!silent&&!/(?:不要|不加|不用|无|关闭|去掉|no)\s*(?:音效|sfx|sound effects)|只要(?:音乐|配乐|bgm)/i.test(brief);
  const original=/原创|从零|自行生成|不复用|from scratch/i.test(brief);
  const library=files.filter(f=>f.kind==='audio'&&!f.reference&&(f.required||!original));
  const pick=re=>library.find(f=>re.test([f.label,f.name,f.usage,f.tags].join(' ')));
  const bed=pick(/配乐|背景音乐|bgm|music|arcade|dream/i);
  const game=/游戏|闯关|合成球|街机|战斗|game|arcade/i.test(brief);
  const recipe=score(game?'arcade':'dream');
  recipe.seconds=Math.min(settings.seconds,60);
  recipe.gain=.65;
  return {music,effects,bed,recipe,pick};
}

// Complete only missing roles on the first full video. Preserve explicit
// composition, event targets, timing and existing links.
export function completeSound(program,config){
  if(!Array.isArray(program?.objects))return program;
  const {music,effects,bed,recipe,pick}=soundtrack(config.brief,config.files,config.settings);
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
  if(audio.some(n=>effect(n)?!effects:!music))throw Error('请移除用户明确禁止的音轨并保留其他声音');
  if(program.soundtrack===false)return program;
  if(music&&program.soundtrack?.music!==false&&!audio.some(n=>!effect(n))){
    objects.push({id:unique('vb-bed'),name:'背景音乐',kind:'audio',props:{loop:true},
      ...(bed?{path:bed.path}:{sound:recipe})});
  }
  if(effects&&program.soundtrack?.effects!==false&&!audio.some(effect)){
    const events=Array.isArray(program.simulation?.events)?program.simulation.events:[];
    const candidates=events.filter(e=>Number.isInteger(e?.f)).map(e=>({from:e.f,id:e.result,tag:e.id,event:e}));
    if(!candidates.length){
      for(const n of objects)if(n?.id&&!n.repeat&&n.kind!=='audio'&&!n.audio&&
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
        ...(local?{path:local.path,to:Math.min(config.settings.fps*config.settings.seconds,from+Math.ceil((local.duration||.5)*config.settings.fps))}:
          {sound:{...score(tone),gain:.55}})};
      if(owner){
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
  return {...program,objects};
}
