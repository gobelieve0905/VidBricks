import {maxLayers} from '../runtime/src/creation-limits.mjs';
import {expandKeyEdits,instanceFields} from './key-edits.mjs';
import {Type} from 'typebox';
import {readWorkspace} from './project-workspace.mjs';

const fields=['component','kind','content','path','typography','fontWeight','textAlign','align','name','from','to','pivot','size','x','y','scale','scaleX','scaleY','opacity','volume','rotate','rotation','parentId','editGroup','keys','motion','text','fontSize','color','props','role','blendMode','link','anchor','related','sync','sound'];
// Keep the template and its formula index intact when editing one repeated
// layer. Reject ambiguous IDs before any write.
function instance(rows,id){
  let match;
  for(const template of rows.values()){
    if(!Number.isSafeInteger(template.repeat)||template.repeat<2||template.repeat>maxLayers||
      typeof template.id!=='string'||!template.id.includes('{i}'))continue;
    const at=template.id.indexOf('{i}');
    if(!id.startsWith(template.id.slice(0,at)))continue;
    const digits=id.slice(at).match(/^\d+/)?.[0]??'';
    for(let k=1;k<=Math.min(String(maxLayers).length,digits.length);k++){
      const i=Number(digits.slice(0,k));
      if(i>=template.repeat||template.id.replaceAll('{i}',String(i))!==id)continue;
      if(match||rows.has(id))throw Error('目标重复 '+id);
      match={template,i};
    }
  }
  return match;
}
// A single atomic draft write. This tool never operates on the user's saved timeline.
export function patchTool(root,writer){
  return {
    name:'video_patch',label:'Correct related tracks',
    description:'Patch existing scene.json layers by exact id including repeat instances (tile-2). sound merges recipe fields, tracks replaces all voices. Optional events upserts absolute timeline events by id with name,base,min,max. Absolute [from,to), keys[].f strictly increasing. Opacity/volume 0–100%, scale 0–400%, 1 means 1%. editGroup links layers across phases without changing render order. changes replaces only listed fields ('+fields.join(', ')+'). keys replaces the track. keyEdits:[{f:12,x:8}] updates existing frames. keyInsert adds keys, keyRemove deletes existing frames. props and motion merge by property. Use edit for removals or other fields. Recheck with video_check.',
    parameters:Type.Object({events:Type.Optional(Type.Array(Type.Unknown(),{minItems:1})),patches:Type.Optional(Type.Array(Type.Object({
      id:Type.String({minLength:1}),changes:Type.Object({},{additionalProperties:true})
    }),{minItems:1}))}),
    async execute(call,{patches=[],events}){
      if(!Array.isArray(patches)||!patches.length&&!events)throw Error('请指定需修改的对象或事件');
      const path='scene.json';
      const scene=JSON.parse((writer.read?writer.read():readWorkspace(root,path))??'null');
      if(!Array.isArray(scene?.objects)||scene.delta)throw Error('请先写入完整场景');
      const rows=new Map(scene.objects.map(o=>[o.id,o]));
      const seen=new Set();
      if(rows.size!==scene.objects.length)throw Error('请先消除重复 ID');
      if(events!==undefined){
        if(!Array.isArray(events)||!events.length||scene.simulation||scene.playback)
          throw Error('请在原模拟中维护事件，独立时间线需提供事件数组');
        scene.events??=[];
        const updated=new Set();
        for(const e of events){
          if(typeof e?.id!=='string'||!e.id||updated.has(e.id)||typeof e.name!=='string'||
            ![e.base,e.min,e.max].every(Number.isSafeInteger)||e.min<0||e.min>e.base||e.max<e.base)
            throw Error('事件需唯一 id、name 和整数帧 min ≤ base ≤ max');
          updated.add(e.id);
          const index=scene.events.findIndex(old=>old.id===e.id);
          if(index<0)scene.events.push(e);
          else scene.events[index]={...scene.events[index],...e};
        }
      }
      for(const {id,changes} of patches){
        if(!id||typeof id!=='string'||seen.has(id))throw Error('目标缺失或重复 '+id);
        seen.add(id);
        if(!changes||!Object.keys(changes).length)throw Error('缺少 changes '+id);
        const single=instance(rows,id);
        let row=rows.get(id);
        if(single){
          const {template,i}=single;
          template.instances??={};
          row={...template,...template.instances[i]};
        }
        if(!row)throw Error('目标缺失或重复 '+id);
        if(changes.component!==undefined&&changes.kind!==undefined)throw Error('请只指定一种图层类型 '+id);
        const patch=expandKeyEdits(row,changes);
        // A later shorthand color edit must supersede the existing shape tint.
        // An explicit tint in this same patch still takes precedence.
        const shape=['rectangle','ellipse'].includes(patch.kind??row.kind)&&!row.resourceId&&!row.part;
        for(const [key,value] of Object.entries(patch)){
          if(!fields.includes(key)||value==null)throw Error('不支持修改字段 '+key);
          if(single&&!instanceFields.has(key))
            throw Error('该实例不支持修改 '+key);
          if(key==='component'||key==='kind'){
            if(typeof value!=='string'||!value.trim())throw Error('图层类型无效 '+id);
            if(row.part||row.resourceId)throw Error('资源实例请通过整层源码切换类型 '+id);
            if(key==='component')delete row.kind;
            else delete row.component;
          }
          if(key==='sound'&&(row.kind!=='audio'||row.path||row.component||row.paths||row.content))
            throw Error('sound 仅用于无素材的原创音轨 '+id);
          if(key==='props'||key==='motion'||key==='sound'){
            if(typeof value!=='object'||Array.isArray(value))throw Error(key+' 需要对象');
            const prior={...row[key]};
            if(key==='sound'&&Object.hasOwn(value,'tracks')&&prior.tracks===undefined)
              for(const field of ['wave','notes','attack','decay','brightness'])delete prior[field];
            row[key]={...prior,...value};
          }else row[key]=value;
          if(single)(single.template.instances[single.i]??={})[key]=row[key];
        }
        if(shape&&Object.hasOwn(patch,'color')){
          row.props={...row.props,tint:patch.props?.tint??patch.color};
          delete row.color;
          delete row.fill;
          delete row.props.fill;
        }
      }
      return writer.execute(call,{path,content:JSON.stringify(scene)});
    }
  };
}
