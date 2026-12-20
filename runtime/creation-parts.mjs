import {maxLayers} from './src/creation-limits.mjs';
import {expandSeries} from './creation-series.mjs';
import {formula} from './creation-formula.mjs';

// Every instance owns a private namespace. Children may bind to an earlier
// sibling group, never to a similarly named layer outside this instance.
export function expandParts(root,layer,index,parts,scene,rows,add){
  const visiting=new Set();
  function visit(row,group,outer){
    if(!row.part)return;
    const children=parts?.[row.part];
    if(!Array.isArray(children)||!children.length||children.length>100)throw Error('请定义组件 '+row.part);
    if(visiting.has(row.part))throw Error('组件引用循环 '+[...visiting,row.part].join(' → '));
    visiting.add(row.part);
    const local=new Map();
    for(const child of children){
      if(typeof child?.id!=='string'||!child.id)throw Error('组件内每层需要 ID '+row.part);
      const override=row.overrides?.[child.id]??{};
      const item={...child,...override};
      if(override.paths)delete item.path;
      else if(override.path)delete item.paths;
      const count=item.repeat??1;
      if(!Number.isSafeInteger(count)||count<1||count>maxLayers||count>1&&!child.id.includes('{i}'))
        throw Error('组件内 repeat 需为 1–'+maxLayers+'，重复层 ID 需含 {i}');
      for(let j=0;j<count;j++){
        const i=item.repeat===undefined?outer:j;
        const key=child.id.replaceAll('{i}',String(i));
        const parent=item.parentId==null?group:local.get(item.parentId.replaceAll('{i}',String(i)));
        if(!parent?.group)throw Error('组件父组必须在同一实例内先定义 '+item.parentId);
        if(local.has(key))throw Error('组件内 ID 重复 '+key);
        const env={i,rows,w:scene.width,h:scene.height,pi:Math.PI,t:0,f:parent.from,time:0,fps:scene.fps};
        const offset=item.offset??[0,0];
        if(!Array.isArray(offset)||offset.length!==2)throw Error('组件偏移需要两个坐标 '+key);
        const pivot=offset.map((value,k)=>parent.pivot[k]+formula(value,group.id+':'+key,'offset.'+k,parent.from)(env));
        const node={...item,...(item.part?{kind:'group'}:{}),id:group.id+':'+key,
          parentId:parent.id,family:row.part+':'+key,pivot,from:item.from??parent.from,to:item.to??parent.to};
        const part=add(expandSeries({objects:[node]}).objects[0],i);
        local.set(key,part);
        visit(item,part,i);
      }
    }
    visiting.delete(row.part);
  }
  visit(root,layer,index);
}
