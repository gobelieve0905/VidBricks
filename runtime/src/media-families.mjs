// Cluster numbered or lettered siblings, keeping directories and media types separate.
// A cluster is a suggestion, never a requirement to use the entire library.
export function mediaFamilies(files){
  const groups=new Map();
  for(const {path,kind} of files){
    if(kind!=='image')continue;
    const stem=path.replace(/\.[^./]+$/,'');
    const folder=stem.slice(0,stem.lastIndexOf('/')+1);
    const name=stem.slice(folder.length);
    const match=name.match(/^(.*?)(?:[ _.-]+([a-z])|[ _.-]*(\d+)|^([a-z]))$/i);
    if(!match)continue;
    const key=folder+match[1].toLowerCase()+(match[3]?'#':'*');
    if(!groups.has(key))groups.set(key,[]);
    groups.get(key).push(path);
  }
  return [...groups.values()].filter(paths=>paths.length>=3)
    .map(paths=>paths.sort((a,b)=>a.localeCompare(b,'en',{numeric:true})));
}

// Always keep explicit references. When sharing additional thumbnails is enabled,
// sample one member of each family before spending slots on near-duplicates.
export function previewCandidates(files,chosen,brief){
  const family=new Map();
  for(const paths of mediaFamilies(files))for(const path of paths)family.set(path,paths);
  const seen=new Set();
  const text=brief.replace(/@【[^】]*】/g,' ').toLowerCase();
  return files.map(file=>{
    const group=family.get(file.path);
    const name=file.path.split('/').pop().replace(/\.[^.]+$/,'').toLowerCase();
    const mentioned=[name,file.name,...(Array.isArray(file.tags)?file.tags:[])].some(label=>
      typeof label==='string'&&label.length>1&&text.includes(label.toLowerCase()));
    const score=chosen.has(file.path)?4:mentioned?3:
      group?(seen.has(group)?0:2):1;
    if(group)seen.add(group);
    return {file,score};
  }).sort((a,b)=>b.score-a.score).map(item=>item.file);
}
