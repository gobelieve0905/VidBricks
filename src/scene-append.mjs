import {Type} from 'typebox';
import {readWorkspace} from './project-workspace.mjs';

// A batch is an independent checkpoint in the isolated Studio workspace.
// Use the same writer, path checks and size limits as a complete scene.
export function appendTool(root,writer){
  return {
    name:'video_append',label:'Append editable layers',
    description:'Append a batch of new scene.json objects with unique IDs, in drawing order. Creates {objects:[]} if absent. Never replaces existing layers. Use edit for corrections and video_check when complete.',
    parameters:Type.Object({objects:Type.Array(Type.Object({id:Type.String({minLength:1})},{additionalProperties:true}),{minItems:1,maxItems:64})}),
    async execute(id,{objects}){
      if(!Array.isArray(objects)||objects.length<1||objects.length>64)throw Error('一次追加 1–64 个对象');
      const path='scene.json';
      const current=JSON.parse(readWorkspace(root,path)??'{"objects":[]}');
      if(!Array.isArray(current?.objects)||current.delta)throw Error('只能追加到包含 objects 的完整场景');
      const ids=new Set(current.objects.map(row=>row.id));
      for(const row of objects){
        if(typeof row?.id!=='string'||!row.id.trim()||ids.has(row.id))throw Error('请提供新的独立 ID，已有对象用 edit 修改');
        ids.add(row.id);
      }
      current.objects.push(...objects);
      return writer.execute(id,{path,content:JSON.stringify(current)});
    }
  };
}
