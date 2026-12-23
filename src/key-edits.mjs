// The patch tool and compiler allow the same per-instance overrides.
export const instanceFields=new Set(['keys','motion','from','to','pivot','size','x','y','scale','scaleX','scaleY','opacity','rotate','rotation','link','anchor','related','sync']);

// Sparse updates never synthesize missing keys or replace a partial track.
export function expandKeyEdits(row,changes){
  if(!Object.hasOwn(changes,'keyEdits'))return changes;
  const {keyEdits,...rest}=changes;
  if(!Array.isArray(row.keys)||!Array.isArray(keyEdits)||!keyEdits.length||Object.hasOwn(rest,'keys'))
    throw Error('keyEdits 需要已有轨道，不与 keys 同时提交');
  const keys=row.keys.slice(),index=new Map(keys.map((k,i)=>[k.f,i]));
  if(index.size!==keys.length)throw Error('原轨道存在重复帧');
  for(const patch of keyEdits){
    const f=patch?.f;
    if(!Number.isSafeInteger(f)||!index.has(f)||Object.keys(patch).length<2||
      Object.keys(patch).some(k=>!['f','x','y','scale','scaleX','scaleY','opacity','rotate','rotation','ease'].includes(k)))
      throw Error('keyEdits 未找到唯一帧或字段无效 '+f);
    const i=index.get(f);
    keys[i]={...keys[i],...patch};
    index.delete(f);
  }
  return {...rest,keys};
}
