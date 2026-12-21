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

// Accept the documented single-composition interchange form at all authoring
// boundaries. The project shell is never a destination or executable input.
export function sceneProgram(input,id){
  if(!input||typeof input!=='object'||!Object.hasOwn(input,'compositions'))return input;
  const {compositions,components,componentVersions,entry,runtimeVersion,positionVersion,contentVersion,timingVersion,...extra}=input;
  const fail=message=>{throw Error(message+'。请在 scene.json 顶层提交 {"objects":[...]}，原生工程由宿主生成');};
  if(Object.keys(extra).length||!Array.isArray(compositions)||compositions.length!==1)
    fail('工作稿只能接收一份合成，不能同时写工程级字段或多个合成');
  const source=compositions[0];
  if(!source||!Array.isArray(source.objects)||source.id!=null&&source.id!==id)fail('合成标识与当前任务不符或缺少 objects');
  const {id:identity,layerVersion,animationVersion,layerEntry,timing,...scene}=source;
  if(components!==undefined){
    if(scene.components!==undefined||!Array.isArray(components))fail('组件声明冲突');
    scene.components=components;
  }
  if(timing!==undefined){
    if(!timing||typeof timing!=='object'||Object.keys(timing).some(key=>!['duration','events'].includes(key)))
      fail('合成含工作稿不能安全转换的时间设置');
    for(const key of ['duration','events']){
      if(timing[key]===undefined)continue;
      if(scene[key]!==undefined&&JSON.stringify(scene[key])!==JSON.stringify(timing[key]))fail('重复声明的 '+key+' 不一致');
      scene[key]=timing[key];
    }
  }
  return scene;
}
