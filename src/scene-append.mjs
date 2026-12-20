import {Type} from 'typebox';
import fs from 'node:fs';
import path from 'node:path';
import {readWorkspace} from './project-workspace.mjs';

// Store normal absolute tracks. No segment-specific playback state, and
// existing cross-shot layers keep their original clocks and identities.
function appendShot(root,scene,shot,objects,context){
  const shots=scene.shots??[];
  const file=path.join(root,'.studio.json');
  const stat=!context&&fs.lstatSync(file,{throwIfNoEntry:false});
  if(stat&&(!stat.isFile()||stat.size>16_000_000))throw Error('项目规格记录无效');
  const settings=context||stat&&JSON.parse(fs.readFileSync(file,'utf8')).settings;
  const duration=settings?Math.round(settings.seconds*settings.fps):scene.duration;
  if(!Array.isArray(shots)||!shot||typeof shot.name!=='string'||!shot.name.trim()||
    !Number.isSafeInteger(shot.from)||shot.from!==(shots.at(-1)?.to??0)||
    !Number.isSafeInteger(shot.to)||shot.to<=shot.from||
    duration!=null&&shot.to>duration)throw Error('分镜需从上一镜结束帧连续追加，首镜从 0 开始且不可超过全片');
  const {name,from,to}=shot;
  scene.shots=[...shots,{name,from,to}];
  return objects.map(row=>{
    const start=row.from??0,end=row.to??to-from;
    if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start<0||start>=end||end>to-from)
      throw Error(row.id+' 分镜内起止帧越界，请用本镜内的相对整数帧');
    const layer={...row,from:from+start,to:from+end};
    if(row.keys!==undefined){
      if(!Array.isArray(row.keys)||row.keys.some((k,i)=>!Number.isSafeInteger(k?.f)||k.f<start||k.f>=end||
        i>0&&k.f<=row.keys[i-1].f))throw Error(row.id+' 分镜内关键帧越界或顺序错误');
      layer.keys=row.keys.map(k=>({...k,f:k.f+from}));
    }
    return layer;
  });
}

// A batch is an independent checkpoint in the isolated Studio workspace.
// Use the same writer, path checks and size limits as a complete scene.
export function appendTool(root,writer){
  return {
    name:'video_append',label:'Append editable layers',
    description:'Append new scene.json layers with unique IDs. Optional shot appends a contiguous absolute frame interval [from,to). Only in that batch, top-level layer from, to and keys.f are shot-relative integers. Formulas use global f. Omit shot for absolute or cross-shot layers. Use video_patch for edits and video_check when complete.',
    parameters:Type.Object({
      shot:Type.Optional(Type.Object({name:Type.String({minLength:1}),from:Type.Integer({minimum:0}),to:Type.Integer({minimum:1})})),
      objects:Type.Array(Type.Object({id:Type.String({minLength:1})},{additionalProperties:true}),{minItems:1})}),
    async execute(id,{objects,shot}){
      if(!Array.isArray(objects)||objects.length<1)throw Error('请追加至少一个对象');
      const path='scene.json';
      const current=JSON.parse((writer.read?writer.read():readWorkspace(root,path))??'{"objects":[]}');
      if(!Array.isArray(current?.objects)||current.delta)throw Error('只能追加到包含 objects 的完整场景');
      const ids=new Set(current.objects.map(row=>row.id));
      for(const row of objects){
        if(typeof row?.id!=='string'||!row.id.trim()||ids.has(row.id))throw Error('请提供新的独立 ID，已有对象用 edit 修改');
        ids.add(row.id);
      }
      current.objects.push(...(shot===undefined?objects:appendShot(root,current,shot,objects,writer.settings)));
      return writer.execute(id,{path,content:JSON.stringify(current)});
    }
  };
}
