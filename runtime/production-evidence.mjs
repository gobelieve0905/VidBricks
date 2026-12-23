// A mention is context, never permission to require a particular asset.
// Filenames and embedded text don't determine the role of a reference.
export function mediaRole(file,brief=''){
  if(file.required)return 'required';
  if(!file.reference)return 'optional';
  const name=file.path.split('/').at(-1);
  for(const m of brief.matchAll(/@【素材\s*·\s*([^】]+)】/g)){
    if(m[1]!==file.path&&m[1]!==name)continue;
    const before=brief.slice(0,m.index).replace(/@【[^】]*】/g,'').split(/[。；\n]/).at(-1).slice(-48);
    const cue=[...before.matchAll(/玩法|gameplay|片尾|结尾|ending|end card|风格|样式|造型|style/ig)].at(-1)?.[0];
    if(cue)return /玩法|gameplay/i.test(cue)?'gameplay':/风格|样式|造型|style/i.test(cue)?'style':'ending';
  }
  return 'reference';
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
  const current=r=>!proofs.get(r.asset)?.revision||r.revision===proofs.get(r.asset).revision;
  const sources=observed.sources.filter(current),audio=observed.audio.filter(current);
  const referenced=files.filter(f=>f.required||f.reference).map(file=>{
    const {path,role,required,reference}=file;
    const reads=sources.filter(s=>s.asset===path);
    const analysis=program?.references?.find?.(r=>r.path===path);
    return {path,role,required,reference,used:report?.assets?.includes(path),
      preview:file.image,measured:audio.some(a=>a.asset===path),
      evidence:reads.length||proofs.get(path)?.source==='verifiedPixels'?'pixels':file.image?'thumbnail':'unseen',
      analysis:analysisStatus(analysis)};
  });
  return {...observed,sources,audio,referenced,...(previous?{previous}:{})};
}
