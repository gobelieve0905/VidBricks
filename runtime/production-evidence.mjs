// A mention provides context. It cannot by itself require or forbid reuse.
const mediaToken=/@【(?:素材|Media)\s*·\s*([^】]+)】/gi;
const negative=/不要|禁止|无需|不用|不许|不参考|别再?参考|不需要|取消|不再|(?:do not|don['’]t|never|without|\bno\b|\bnot\b)/i;
const uncertain=/[?？]|假设|如果|是否|例如|比如|\b(?:what if|example|suppose)\b/i;
function roleIn(text){
  const cue=[...text.matchAll(/玩法|游戏机制|\b(?:gameplay|game mechanics?|ending|end card|style)\b|片尾|结尾|风格|样式|造型/ig)].at(-1)?.[0];
  if(!cue)return;
  if(negative.test(text)||uncertain.test(text))return 'reference';
  if(/玩法|游戏机制|gameplay|game mechanics?/i.test(cue)){
    if(!/参考|参照|仿照|借鉴|照着|复刻|reference|based on|follow|replicate|recreate/i.test(text))return;
    return 'gameplay';
  }
  return /风格|样式|造型|style/i.test(cue)?'style':'ending';
}
function purposeIn(text){
  if(uncertain.test(text))return;
  if(/可选|不必(?:使)?用|无需(?:使)?用|不(?:是|再)?必用|取消必用|\b(?:optional|not required|no need to use)\b/i.test(text))return 'optional';
  // Do not turn a partial instruction like "don't use its audio" into an
  // exclusion of the whole asset, even as a suggestion.
  if(/^(?:请|改为|这次|现在|还是|please\s+)?(?:(?:不要|禁止|不许|别|不得|请勿)再?(?:使|采)?用|排除|exclude|(?:do not|don['’]t|never) (?:use|include))$/i.test(text))return 'excluded';
  if(negative.test(text))return;
  if(/(?:仅|只)(?:作|做|供|用作|用于|作为)?(?:参考|参照|借鉴)|\breference[- ]only\b|\bonly (?:as|for) (?:a |the )?(?:\w+ )?reference\b/i.test(text))return 'reference-only';
  if(/必用|必须(?:要)?(?:使|采)?用|\b(?:required|must (?:use|include|be used))\b/i.test(text))return 'required';
  if(/参考|参照|借鉴|\breference\b/i.test(text))return 'reference';
}
function index(map,name,path){
  if(name)map.set(name,map.has(name)&&map.get(name)!==path?null:path);
}
export function mediaHints(files,brief='',mentions=[]){
  const hints=new Map(),aliases=new Map(),tokens=new Map();
  for(const file of files){
    for(const name of [file.name,file.path,file.path.split('/').at(-1)])index(aliases,name,file.path);
  }
  if(!aliases.size)return hints;
  for(const m of mentions)if(m.type==='asset')index(tokens,m.token,m.path);
  // Mask quoted instructions without changing character offsets into the brief.
  const text=brief.replace(/“[^”]*”|「[^」]*」|『[^』]*』|"[^"]*"|‘[^’]*’|(?:^|\s)'[^'\n]*'|\x60[^\x60]*\x60/g,m=>' '.repeat(m.length));
  const matches=[...text.matchAll(mediaToken)];
  for(const [i,m] of matches.entries()){
    const key=m[1].trim();
    const path=tokens.has(m[0])?tokens.get(m[0]):aliases.has(key)?aliases.get(key):aliases.get(key.split(/\s+·\s+/).at(-1));
    if(!path)continue;
    const prev=matches[i-1],next=matches[i+1],end=m.index+m[0].length;
    const gap=text.slice(prev?prev.index+prev[0].length:0,m.index);
    const left=gap.split(/[。；;！!\n]|\.(?=\s|$)/).at(-1);
    let before=left.split(/[，,]/).at(-1);
    if(/^(?:参考|参照|reference)$/i.test(before.trim()))before=left.split(/(?<=[，,])/).slice(-2).join('');
    const right=text.slice(end,next?.index);
    let after=right.split(/[。；;！!\n，,]|\.(?=\s|$)/)[0];
    // "style A gameplay B" has no punctuation. Don't attach B's modifier to A.
    if(next&&after===right&&(roleIn(before)||purposeIn(before.trim())))after='';
    if(prev&&before===gap&&(roleIn(after)||purposeIn(after.trim())))before='';
    const local=(before+' '+after).trim();
    const role=roleIn(local),purposeHint=purposeIn(local);
    const quote=brief.slice(m.index-before.length,end+after.length).trim();
    hints.set(path,{quote,role,purposeHint});
  }
  return hints;
}
export function referenceRoles(files,brief='',mentions=[]){
  const hints=mediaHints(files.filter(f=>f.reference),brief,mentions);
  return new Map([...hints].filter(([,h])=>h.role).map(([path,h])=>[path,h.role]));
}
export function mediaRole(file,brief=''){
  if(file.required)return 'required';
  if(!file.reference)return 'optional';
  return referenceRoles([file],brief).get(file.path)??'reference';
}

export function gameplaySources(files,request,brief=''){
  if(request.value!=='reference')return [];
  const references=files.filter(f=>f.kind==='video'&&f.reference&&!f.excluded);
  const purpose=f=>f.referenceRole??f.role;
  const marked=references.filter(f=>purpose(f)==='gameplay');
  // An unqualified "this clip" is resolvable only with one possible source.
  if(!marked.length&&references.length===1&&!['style','ending'].includes(purpose(references[0]))&&
    !brief.match(mediaToken)&&/原片|素材|视频|录像|\b(?:clip|video|footage)\b/i.test(request.raw))return references;
  return marked;
}

export function analysisStatus(analysis){
  if(!analysis)return 'none';
  const values=['composition','motion','rhythm'].map(key=>analysis[key]?.trim?.()??'');
  return values.some(s=>!s||/^(?:x+|待定|待分析|todo|n\/?a|unknown|[.。…?？-]+)$/i.test(s))?'incomplete':'declared';
}

// A restored checkpoint documents earlier observations. Keep those separate
// from the current turn's counts and never reuse draft frames for approval.
export function priorMedia(files,observations){
  const paths=new Set(files.map(f=>f.path));
  const allowed=r=>paths.has(r?.asset);
  const merge=key=>{
    const available=[observations?.previous?.[key],observations?.[key]].filter(Array.isArray).flat().filter(allowed);
    return [...new Map(available.map(row=>[JSON.stringify(row),row])).values()];
  };
  const sources=merge('sources'),audio=merge('audio');
  if(sources.length||audio.length)return {sources,audio};
}
export function productionEvidence(files,program,report,ledger,previous){
  const observed=ledger.summary();
  const proofs=new Map(report?.referenceEvidence?.map(row=>[row.asset,row]));
  const current=r=>{
    if(r.unusable)return false;
    if(!r.asset)return !report?.revision||report.revision===r.revision;
    if(report?.assetRevisions)return !!r.revision&&report.assetRevisions.get(r.asset)===r.revision;
    const revision=proofs.get(r.asset)?.revision;
    return !revision||r.revision===revision;
  };
  const sources=observed.sources.filter(current),audio=observed.audio.filter(current);
  const referenced=files.filter(f=>f.required||f.reference||f.excluded).map(file=>{
    const {path,role,referenceRole,required,userRequired,reference,referenceOnly,excluded,purpose,source,version,compiledVersion,quote,purposeHint,hintSource}=file;
    const reads=sources.filter(s=>s.asset===path);
    const analysis=program?.references?.find?.(r=>r.path===path);
    const proof=proofs.get(path);
    return {path,role,referenceRole,required,userRequired,reference,referenceOnly,excluded,purpose,source,version,compiledVersion,quote,purposeHint,hintSource,
      used:report?.assets?.includes(path),
      preview:file.image,measured:audio.some(a=>a.asset===path),
      evidence:reads.length||proof?.source==='verifiedPixels'&&current(proof)?'pixels':file.image?'thumbnail':'unseen',
      analysis:analysisStatus(analysis)};
  });
  return {...observed,sources,audio,referenced,...(previous?{previous}:{})};
}
