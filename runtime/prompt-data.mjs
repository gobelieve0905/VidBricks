// Only change the wire representation. The host retains all paths, turns and
// evidence in their original order for validation and subsequent edits.
export function compactFamilies(families,sections){
  if(!Array.isArray(families))return families;
  const packed=families.map(paths=>{
    if(!Array.isArray(paths)||paths.length<8)return paths;
    const match=/^(.*?)(\d+)(\.[^/.]+)$/.exec(paths[0]);
    if(!match)return paths;
    const [,prefix,digits,suffix]=match,first=Number(digits),last=first+paths.length-1;
    if(!Number.isSafeInteger(last)||!paths.every((p,i)=>p===prefix+(first+i)+suffix))return paths;
    return {prefix,first,last,suffix};
  });
  const note='mediaFamilies 的区间代表 prefix + 十进制序号 + suffix，含 first 和 last，对应 files 中的连续编号素材。';
  if(JSON.stringify(packed).length+note.length>=JSON.stringify(families).length)return families;
  sections.push(note);
  return packed;
}

export function compactTurns(turns,sections){
  if(!Array.isArray(turns)||turns.length<2)return turns;
  const seen=new Map();
  const packed=turns.map((turn,i)=>{
    const row={...turn};
    for(const field of ['prompt','result']){
      const text=turn[field];
      if(typeof text!=='string'||text.length<40)continue;
      const key=field+'\n'+text;
      if(seen.has(key))row[field]={sameAs:seen.get(key)};
      else seen.set(key,i+1);
    }
    return row;
  });
  const note='conversation 中 sameAs 表示逐字复用第几轮的同名字段，从 1 开始。轮次、接受状态和重复指令仍分别生效。';
  if(JSON.stringify(packed).length+note.length>=JSON.stringify(turns).length)return turns;
  sections.push(note);
  return packed;
}

// Group adjacent siblings only. Keep explicit paths and enriched records intact.
export function directoryGroups(groups,brief=''){
  const result=[];
  for(const group of groups){
    if(!group.paths||group.path){result.push(group);continue;}
    const {kind,paths}=group;
    let start=0;
    for(let i=0;i<paths.length;){
      const dir=paths[i].slice(0,paths[i].lastIndexOf('/')+1);
      let end=i+1;
      while(end<paths.length&&paths[end].slice(0,paths[end].lastIndexOf('/')+1)===dir)end++;
      if(dir&&end-i>=6&&!paths.slice(i,end).some(path=>brief.includes(path))){
        if(start<i)result.push({kind,paths:paths.slice(start,i)});
        result.push({kind,dir,paths:paths.slice(i,end).map(path=>path.slice(dir.length))});
        start=end;
      }
      i=end;
    }
    if(start<paths.length)result.push({kind,paths:paths.slice(start)});
  }
  return result;
}

// Numeric runs can arrive in either catalog order or numeric order.
// Reject any representation that does not reproduce every original path.
export function compactRuns(files,brief,notes){
  const packed=files.map(row=>{
    if(!row.paths||row.paths.length<12||Object.keys(row).some(k=>!['kind','dir','paths'].includes(k)))return row;
    const {kind,dir='',paths}=row;
    const match=/^(.*?)(\d+)(\.[^/.]+)$/.exec(paths[0]);
    if(!match||paths.some(p=>brief.includes(dir+p)))return row;
    const [,prefix,digits,suffix]=match,first=Number(digits),last=first+paths.length-1;
    if(!Number.isSafeInteger(last))return row;
    const names=paths.map((_,i)=>prefix+(first+i)+suffix);
    const equal=()=>names.every((name,i)=>name===paths[i]);
    const lexical=!equal();
    if(lexical)names.sort();
    if(!equal())return row;
    return {kind,run:{prefix:dir+prefix,first,last,suffix,...(lexical?{lexical:true}:{})}};
  });
  const note='files 的 run 表示同 kind 独立素材，完整路径为 prefix + 无前导零十进制编号 + suffix，含 first 和 last。lexical 为真按文件名排序，否则按编号排序。';
  if(Buffer.byteLength(JSON.stringify(packed)+note)>=Buffer.byteLength(JSON.stringify(files)))return files;
  notes.push(note);
  return packed;
}
