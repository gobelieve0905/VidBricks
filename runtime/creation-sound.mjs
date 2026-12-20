// Normalize only authoring syntax. The renderer still checks every note,
// voice, duration, PCM budget and the resulting mix.
const voiceFields=['wave','notes','attack','decay','brightness'];
export function audioError(row,field,reason,fix){
  const object=row?.id,frame=row?.from??0;
  return Object.assign(Error([object,field,reason].filter(Boolean).join(' · ')),{
    issue:{code:'AUDIO_RECIPE',object,frame,field,reason,fix:fix??'用 video_patch 按该 ID 修正 sound。保留其余音符、声部和时序，再验收整片。'}
  });
}

function score(row){
  let s=row.sound;
  const bad=(message)=>{throw audioError(row,'sound.tracks',message,
    '每条音轨的 sound 需提供 kind 和 tracks:[{wave,notes:[[起点,长度,MIDI,音量]]}]，音乐另写 bpm 和覆盖所有音符的 beats。用 video_patch 修正该层。');};
  if(!s||!['music','sfx'].includes(s.kind))bad('sound.kind 应为 music 或 sfx');
  if(voiceFields.some(k=>Object.hasOwn(s,k))){
    if(s.tracks!==undefined)bad('单声部字段与 tracks 同时存在，需明确合并到对应声部');
    const track={};
    s={...s};
    for(const key of voiceFields)if(Object.hasOwn(s,key)){track[key]=s[key];delete s[key];}
    s.tracks=[track];
  }
  if(!Array.isArray(s.tracks)||!s.tracks.length)bad('至少需要一条声部');
  let end=0,last=-1;
  for(const [i,t] of s.tracks.entries()){
    const at='sound.tracks['+i+']';
    if(!['sine','triangle','pulse','bell','noise','saw'].includes(t?.wave))
      throw audioError(row,at+'.wave','波形应为 sine、triangle、pulse、bell、noise 或 saw');
    if(!Array.isArray(t.notes)||!t.notes.length)throw audioError(row,at+'.notes','缺少可播放的音符');
    for(const [j,n] of t.notes.entries()){
      if(!Array.isArray(n)||n.length<3||n.length>5||!n.every(Number.isFinite)||
        n[0]<0||n[0]>512||n[1]<.001||n[1]>512||n[2]<0||n[2]>127||n[3]<0||n[3]>1||n[4]<0||n[4]>127)
        throw audioError(row,at+'.notes['+j+']','需要 [起点,长度,MIDI 0–127,可选音量 0–1,可选终音]，音乐以拍计，音效以秒计');
      last=Math.max(last,n[0]);end=Math.max(end,n[0]+n[1]);
    }
  }
  if(s.kind==='music'&&last>=s.beats){
    // Models sometimes supply beats per bar instead of phrase length.
    // Only infer whole, explicitly filled bars. Never discard late notes.
    if(!Number.isInteger(s.beats)||s.beats<1||s.beats>12||end%s.beats||end>512||
       end*60/(s.bpm??120)>(s.seconds??60))
      throw audioError(row,'sound.beats','最后起音在第 '+last+' 拍，超出设定的 '+s.beats+' 拍，请核对完整乐段长度');
    s={...s,beats:end};
  }
  return s;
}
export function normalizeSounds(program){
  if(!Array.isArray(program?.objects))return program;
  let objects;
  const issues=[];
  for(const [i,row] of program.objects.entries()){
    if(row?.sound===undefined)continue;
    try{
      const sound=score(row);
      if(sound===row.sound)continue;
      objects??=program.objects.slice();
      objects[i]={...row,sound};
    }catch(error){
      if(!error.issue)throw error;
      issues.push(error.issue);
      if(issues.length===8)break;
    }
  }
  if(issues.length){
    const [first,...rest]=issues;
    throw Object.assign(Error(first.object+' · '+first.reason),{issue:{...first,
      related:rest.map(({object,field,reason})=>({object,field,reason}))}});
  }
  return objects?{...program,objects}:program;
}
