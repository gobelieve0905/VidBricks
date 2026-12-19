// Only independent native layers may omit identity. Persist the expansion before review.
export function creationDefaults(program,{settings,files}){
  const rows=program?.objects;
  if(!Array.isArray(rows)||!rows.some(r=>r&&!r.component&&!r.resourceId&&(r.text!==undefined||r.path!==undefined)&&(r.id===undefined||r.kind===undefined)))return program;
  if(rows.length>2||Object.keys(program).some(k=>!['objects','width','height','seconds','duration','fps','name','references'].includes(k)))return program;
  const kinds=new Set();
  const objects=rows.map(row=>{
    if(!row||Object.keys(row).some(k=>!['id','name','kind','path','text','motion','keys','pivot','size','color','fontSize','from','to'].includes(k)))
      throw Error('复杂图层请明确提供 id 和类型');
    const title=typeof row.text==='string'&&row.text.trim()&&row.path===undefined;
    const image=row.text===undefined&&typeof row.path==='string'&&files.some(f=>f.path===row.path&&f.kind==='image');
    const kind=title?'text':image?'image':null;
    if(!kind||row.kind!==undefined&&row.kind!==kind)throw Error('简写需要标题文字或已选图片路径 '+(row.path??''));
    if(kinds.has(kind))throw Error('同类对象需明确提供独立 id 和类型');
    kinds.add(kind);
    const {width,height}=settings;
    return {id:title?'vb-title':'vb-product',kind,
      ...(rows.length===2?{pivot:[width/2,height*(title ? .16 : .62)]}:{}),...row};
  });
  return {...program,objects};
}
