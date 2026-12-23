import {gameplayRequest} from './src/creation-requirements.mjs';
import {mixChunks} from './audio.mjs';
import {allAudioDisabled,soundtrack,soundPlan,selectedCues} from './video-sound.mjs';

export const reviewContract='另在顶层给出 evidence，包含 gameplay（玩法、选择和反馈是否符合参考和需求）、art（小屏层级与遮挡）、motion（动画是否连贯、操作前后是否可读）、creative（开场吸引点、结尾及广告承诺）。每项为 {"frames":[抽检绝对帧号],"finding":"可见事实","pass":true}。玩法与运动至少两个不同时刻。证据不足用 pass:null，禁止推测未抽样内容或投放效果。';

const speech=/^(voice|voiceover|voice-over|speech|narration|dialogue|人声|旁白|对白|配音)$/i;
const musicRole=/^(music|bgm|score|soundtrack|background music|配乐|背景音乐|音乐)$/i;

// Measure the export mix after track timing, trim, mute, gain and looping.
// Count stems by audible onset, never by the presence of a file or an ID.
export async function auditMix(snapshot,scene,config,signal){
  const {music,effects,silent}=soundtrack(config.brief,[],config.settings,true);
  const plan=soundPlan(config.brief,config.settings);
  const authored=config.autoSound===false||config.soundtrack==='authored'||config.soundtrack===false||typeof config.soundtrack==='object';
  const strict=plan.sync;
  const rows=scene.objects.filter(n=>n.audio&&!speech.test(n.role));
  // Imported audio shares the Music component. A trigger is meaningful for
  // an unlabelled stem, while explicit music and speech keep their roles.
  const timeline=scene.timing.events??[];
  const targets=new Set(timeline.flatMap(e=>e.targets??[]));
  const member=new Map();
  for(const [id,ids] of config.split??[])for(const stem of ids)member.set(stem,id);
  const scoreIds=new Set((config.musicRows??[]).map(row=>row.id));
  const effect=n=>!musicRole.test(n.role)&&!scoreIds.has(member.get(n.id)??n.id)&&
    (targets.has(n.id)||n.component==='AgentSfx'||n.anchor||
    n.sync==='action'||/^(effect|sfx|音效)$/i.test(n.role)||/音效|\bsfx\b/i.test(n.name));
  const cues=rows.filter(effect),beds=rows.filter(n=>!effect(n));
  const first=new Map(),envelope=new Float32Array(scene.timing.duration);
  const bedIds=new Set(beds.map(r=>r.id));
  const onTrack=(id,f,peak)=>{
    if(peak>24&&!first.has(id))first.set(id,f);
    if(bedIds.has(id))envelope[f]=Math.max(envelope[f],peak);
  };
  let clipped=0,peak=0,cursor=0,early=false;
  const start=2*Math.round(plan.start*48000/scene.fps);
  for await(const block of mixChunks(snapshot,{signal,onTrack})){
    for(const value of block){
      const level=Math.abs(value);
      if(cursor++<start&&level>24)early=true;
      if(level>32767)clipped++;
      if(level>peak)peak=level;
    }
  }
  const events=[...new Set(timeline.map(e=>e.base))];
  const onset=new Map();
  for(const row of cues){
    const key=member.get(row.id)??row.id;
    if(first.has(row.id))onset.set(key,Math.min(onset.get(key)??Infinity,first.get(row.id)));
  }
  const hits=[...new Set(onset.values())];
  const actions=new Set(events);
  if(!actions.size)for(const row of scene.objects)if(!row.audio){
    actions.add(row.from);
    for(const key of row.keys??[])actions.add(key.f);
  }
  const near=(set,f)=>set.has(f)||set.has(f+1)||set.has(f-1);
  const faults=[];
  if(early)faults.push('开头静音区间有声音');
  const requestedMusic=/BGM|配乐|背景音乐|music/i.test(plan.text);
  const requestedEffects=/音效|效果声|sfx/i.test(plan.text);
  if(clipped)faults.push('混音削波 '+clipped+' 个采样');
  if(silent&&peak>24)faults.push('静音要求未满足');
  if(music&&(!authored||requestedMusic)&&!beds.some(n=>first.has(n.id)))faults.push('缺少可听配乐');
  if(effects&&(!authored&&!plan.selective||requestedEffects&&!plan.selective||plan.last)&&!hits.length)faults.push('缺少可听音效');
  if(!music&&beds.length||!effects&&cues.length)faults.push('存在禁用音轨');
  if(strict)for(const n of cues)if((!member.has(n.id)||member.get(n.id)===n.id)&&
    (!onset.has(n.id)||Math.abs(onset.get(n.id)-n.from)>1||!near(actions,onset.get(n.id))))
    faults.push(n.id+' 第 '+n.from+' 帧起音或动作未对齐');
  const hitSet=new Set(hits);
  const wanted=selectedCues(timeline.map(e=>({from:e.base,tag:e.name??e.id})).sort((a,b)=>a.from-b.from),plan);
  const wantedFrames=new Set(wanted.map(r=>r.from));
  if(plan.last&&hits.some(f=>!near(wantedFrames,f)))faults.push('仅在最后一次指定动作添加音效');
  if(effects&&(strict||plan.last))for(const {from:f} of wanted)if(!near(hitSet,f))faults.push('第 '+f+' 帧未检测到动作音效');
  // An authored music accent must also be audible at the actual output time.
  const notes=new Set();
  for(const row of config.musicRows??[]){
    const s=row.sound;
    for(const t of s.tracks)for(const [at,, ,gain=.3] of t.notes)if(gain>0)
      notes.add((row.from??0)+Math.round(at*60/(s.bpm??120)*scene.fps));
  }
  const beats=events.length?events:hits.length?hits:[...actions].filter(f=>f>0);
  if(strict&&music)for(const f of beats){
    if(f<plan.start)continue;
    const local=Math.max(envelope[f-1]??0,envelope[f]??0,envelope[f+1]??0);
    const transient=local>1.3*Math.max(24,envelope[f-2]??0,envelope[f-3]??0);
    if(local<=24||!near(notes,f)&&!transient)faults.push('第 '+f+' 帧缺少可验证的音乐重音');
  }
  if(strict&&music&&!beats.length&&!effects&&!notes.size&&!silent)faults.push('缺少配乐卡点依据');
  return {status:faults.length?'unverified':'passed',music:beds.filter(n=>first.has(n.id)).length,
    cues:hits.length,events:events.length,peak:Math.round(peak),clipped,issues:faults.slice(0,8)};
}

export function missingGameplay(validation,brief){
  const item=validation.requirements?.items.find(i=>i.kind==='gameplay');
  return item?item.status!=='passed':!!gameplayRequest(brief)&&validation.gameplay!=='passed';
}

export function creativeQuality(report,verdict,brief=''){
  const validation=report.validation;
  const evidence={},issues=[];
  const check=(key,label,min)=>{
    const item=verdict?.evidence?.[key];
    const frames=Array.isArray(item?.frames)?[...new Set(item.frames)]:[];
    if(item?.pass===true&&typeof item.finding==='string'&&item.finding.trim()&&frames.length>=min&&frames.every(f=>report.frames.includes(f)||report.observedFrames?.includes(f))){
      evidence[key]={frames,finding:item.finding.slice(0,240)};
      return 'passed';
    }
    issues.push(label+'缺少通过依据');
    return item?.pass===false?'failed':'unverified';
  };
  const audioDisabled=allAudioDisabled(brief);
  const gates={structure:validation.structure,gameplay:check('gameplay','玩法',2),art:check('art','美术',1),
    motion:check('motion','动作',2),audio:audioDisabled?'passed':validation.audio?.status??'unverified',creative:check('creative','广告表达',1)};
  const needsGameplay=missingGameplay(validation,brief);
  if(needsGameplay){
    gates.gameplay='unverified';issues.push(...(validation.requirements?.issues??['缺少实际操作和反馈的依据，请对照当前画面核实']));
  }
  if(validation.missing?.length||validation.gameplay==='failed'||validation.samples?.some(s=>!s.cue&&s.readability==='indistinct')){
    gates.gameplay='unverified';
    issues.push(...validation.missing??[],'玩法事件待核实');
  }
  if(!report.changed){gates.motion='unverified';issues.push('未观察到画面变化');}
  if(!audioDisabled&&gates.audio!=='passed')issues.push(...(validation.audio?.issues??['混音未验收']));
  if(verdict?.pass!==true)issues.push(...(Array.isArray(verdict?.issues)?verdict.issues.map(String):['视觉复核未通过']));
  return {gates,evidence,needsGameplay,issues:issues.slice(0,12).map(s=>s.slice(0,260)),passed:verdict?.pass===true&&Object.values(gates).every(s=>s==='passed')};
}
