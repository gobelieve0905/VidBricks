import {expandKeyEdits} from './key-edits.mjs';
import {Type} from 'typebox';
import {readWorkspace} from './project-workspace.mjs';

const fields=['from','to','pivot','size','x','y','scale','opacity','volume','rotate','rotation','parentId','keys','motion','text','fontSize','color','props','role','blendMode','link','anchor','related','sync'];
// A single atomic draft write. This tool never operates on the user's saved timeline.
export function patchTool(root,writer){
  return {
    name:'video_patch',label:'Correct related tracks',
    description:'Patch existing scene.json layers together by exact id. changes replaces only listed fields ('+fields.join(', ')+'). keys replaces the track. keyEdits:[{f:12,x:8}] updates existing frames only. props and motion merge by property. Use edit for removals or other fields. Recheck with video_check.',
    parameters:Type.Object({patches:Type.Array(Type.Object({
      id:Type.String({minLength:1}),changes:Type.Object({},{additionalProperties:true})
    }),{minItems:1,maxItems:32})}),
    async execute(call,{patches}){
      if(!Array.isArray(patches)||!patches.length||patches.length>32)throw Error('一次修正 1–32 个对象');
      const path='scene.json';
      const scene=JSON.parse(readWorkspace(root,path)??'null');
      if(!Array.isArray(scene?.objects)||scene.delta)throw Error('请先写入完整场景');
      const rows=new Map(scene.objects.map(o=>[o.id,o]));
      const seen=new Set();
      if(rows.size!==scene.objects.length)throw Error('请先消除重复 ID');
      for(const {id,changes} of patches){
        if(!id||typeof id!=='string'||!rows.has(id)||seen.has(id))throw Error('目标缺失或重复 '+id);
        seen.add(id);
        if(!changes||!Object.keys(changes).length)throw Error('缺少 changes '+id);
        const row=rows.get(id);
        for(const [key,value] of Object.entries(expandKeyEdits(row,changes))){
          if(!fields.includes(key)||value==null)throw Error('不支持修改字段 '+key);
          if(key==='props'||key==='motion'){
            if(typeof value!=='object'||Array.isArray(value))throw Error(key+' 需要对象');
            row[key]={...row[key],...value};
          }else row[key]=value;
        }
      }
      return writer.execute(call,{path,content:JSON.stringify(scene)});
    }
  };
}
