// Normalize only native aliases with one lossless interpretation. Never
// rewrite custom components, asset slots, shared definitions or conflicts.
const kinds=new Map([['rect','rectangle'],['rectangle','rectangle'],['ellipse','ellipse'],['circle','ellipse'],['text','text'],['group','group']]);
export function normalizeNative(program){
  if(!Array.isArray(program?.objects))return program;
  let objects;
  for(const [i,row] of program.objects.entries()){
    if(!row||row.component||row.part||row.resourceId||row.path||row.paths)continue;
    const name=row.kind??row.type,kind=kinds.get(name);
    if(!kind||(row.type!=null&&kinds.get(row.type)!==kind))continue;
    if(name==='circle'&&(!Array.isArray(row.size)||row.size.length!==2||row.size[0]!==row.size[1]))continue;
    let layer=row;
    if(kind!==row.kind)layer={...row,kind};
    if(kind==='text'&&row.props&&typeof row.props==='object'&&!Array.isArray(row.props)){
      const props={...row.props};
      for(const key of ['text','fontSize','color']){
        const v=props[key];
        if(v===undefined||row.content?.[key]!=null||row[key]!=null&&row[key]!==v)continue;
        if(key==='fontSize'?!Number.isFinite(v):typeof v!=='string')continue;
        layer={...layer,[key]:v};
        delete props[key];
      }
      if(layer.props!==undefined&&Object.keys(props).length!==Object.keys(row.props).length){
        if(Object.keys(props).length)layer.props=props;
        else delete layer.props;
      }
    }
    if(layer===row)continue;
    objects??=program.objects.slice();
    objects[i]=layer;
  }
  return objects?{...program,objects}:program;
}
