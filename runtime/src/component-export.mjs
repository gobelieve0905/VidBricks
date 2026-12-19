// Resolve the same layer interval for the dialog and the isolated render job.
export function componentRange(graph,ids){
  if(!Array.isArray(ids)||!ids.length||ids.length>graph.nodes.size)throw Error('请选择有效的组件实例');
  const rows=ids.map(id=>graph.nodes.get(id));
  if(rows.some(n=>!n||n.removed||n.invisible||n.cutOut<=n.cutIn))throw Error('组件不存在、已隐藏或不在时间轴内');
  if(rows.every(n=>n.audio))throw Error('请选择可见的画面图层');
  return {from:Math.min(...rows.map(n=>n.cutIn)),to:Math.max(...rows.map(n=>n.cutOut))};
}
