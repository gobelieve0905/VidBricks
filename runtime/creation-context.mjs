import {soundIssue} from './sound-links.mjs';
import {reuseHint} from './resource-plan.mjs';
import {adDirection,agentContract,videoGuide} from '../src/video-guide.mjs';
import {expandKeyEdits} from '../src/key-edits.mjs';
import {relatedIssues} from './creation-diagnostics.mjs';
import {compactRuns,directoryGroups,compactFamilies,compactTurns} from './prompt-data.mjs';
import {queryLimits} from '../src/creation-query.mjs';
import {selectKnowledge} from './creation-knowledge.mjs';
import {wholeVideoBrief} from './src/creation-requirements.mjs';
import {directives,requestedProfile} from './src/turn-directives.mjs';
// Small explicit changes can be returned as a patch. The host owns the rest
// of scene.json, and applies exactly one replacement before full validation.
export function changeTarget(brief,program){
  if(!program||!/(只|仅|单独|局部|only)/i.test(brief)||wholeVideoBrief(brief))return;
  const words=new Set(brief.match(/[a-zA-Z0-9][\w:-]*/g));
  const targets=program.objects.filter(n=>words.has(n.id)&&!n.repeat);
  if(targets.length===1)return targets[0];
}

function mergeFields(base,patch){
  if(!base||!patch||typeof base!=='object'||typeof patch!=='object'||Array.isArray(base)||Array.isArray(patch))return patch;
  return {...base,...Object.fromEntries(Object.entries(patch).map(([key,value])=>
    [key,Object.hasOwn(base,key)?mergeFields(base[key],value):value]))};
}

export function applyDelta(program,target,delta){
  if(!target||delta?.id!==target.id||!delta.changes||Array.isArray(delta.changes)||typeof delta.changes!=='object'||
    Object.keys(delta.changes).some(k=>!['name','props','text','path','paths','content','size','pivot','x','y','scale','opacity','volume','rotate','rotation','blendMode','effects','color','fontSize','motion','keys','keyEdits','from','to','animation'].includes(k)))
    throw Error('局部修改需要目标 ID 和允许的 changes 属性，请勿更换其他轨道');
  if(program?.objects?.filter(n=>n.id===target.id).length!==1)throw Error('局部目标缺失或重复 '+target.id);
  return {...program,objects:program.objects.map(n=>n.id===target.id?mergeFields(n,expandKeyEdits(n,delta.changes)):n)};
}

// Preserve order and use the full per-file form whenever a binding, label,
// timing, preview or other property needs to stay with its path.
function groupPaths(files){
  const result=[];
  for(const file of files){
    if(!file.kind||Object.entries(file).some(([k,v])=>k!=='kind'&&k!=='path'&&v!==undefined)){
      result.push(file);
      continue;
    }
    const previous=result.at(-1);
    if(previous?.paths&&previous.kind===file.kind&&!previous.path)previous.paths.push(file.path);
    else result.push({kind:file.kind,paths:[file.path]});
  }
  return result;
}

// Only defer arrays actually present in the scoped, read-only query index.
// Never abbreviate the brief, constraints, locks, references or other fields.
function deferTracks(payload,index){
  const deferred=[];
  const omit=row=>{
    const source=index.get(row?.id);
    if(!source)return row;
    let result=row;
    for(const field of ['keys','states']){
      const data=row[field];
      if(!Array.isArray(data)||!data.length||source[field]!==data)continue;
      if(result===row)result={...row};
      delete result[field];
      deferred.push({id:row.id,field,count:data.length,first:data[0]?.f,last:data.at(-1)?.f});
    }
    return result;
  };
  const copy={...payload};
  for(const key of ['target','parent','state'])if(copy[key])copy[key]=omit(copy[key]);
  if(Array.isArray(copy.objects))copy.objects=copy.objects.map(omit);
  if(Array.isArray(copy.operation?.objects))copy.operation={...copy.operation,objects:copy.operation.objects.map(omit)};
  if(deferred.length)return {...copy,deferred};
}

export function creationPrompt(options,prior,resources,components,previous,target,correction){
  const {brief,id,settings,files,intent,expectedSubjects,mediaFamilies}=options;
  const payload={brief,id,settings,expectedSubjects,strategy:intent.strategy,prohibited:intent.user.prohibited,files,local:options.local};
  const sections=[options.author?videoGuide('skill'):agentContract(),'结合最新要求、参考和现稿判断创作范围。局改保留无关精修，整体重设计可重构叙事与构图。表现手法自主选择，勿擅改品牌、价格或产品事实。验收时检查连带变化。'];
  const profile=requestedProfile(directives(brief),options.reviewProfile??(options.casualAd?'game-ad':'general'));
  const direction=adDirection(brief,{active:profile==='game-ad',
    local:target||options.local||prior.operation||correction||options.adEdit});
  if(files?.some(f=>f.deferred&&f.reference))sections.push('deferred 参考素材没有可用缩略图。用 video_pick 指定 source 查看原件，解码失败要说明。');
  if(options.reuse&&!correction&&!previous&&!target&&!options.local)sections.push(reuseHint);
  if(direction){
    sections.push(direction);
    if(!target&&!options.local&&!options.adEdit&&!correction)
      sections.push('关键动作标明 simulation.events 的 f，或 events 的 id、name、base、min、max。按需选择原声、静音、BGM、动作音效或旁白，按实际事件帧同步。动作音效用 role:sfx，按实际事件帧填写 from。明确静音或关闭某一类时遵守该范围。soundtrack:"authored" 保留编排，"auto" 请求补声。自编音轨用 sound:{kind:"sfx",tracks:[{wave:"bell",notes:[[0,0.2,72,0.3]]}]}，music 另写 bpm 和完整乐段总拍数 beats。');
  }
  if(!previous&&!target&&!prior.operation&&!options.local&&!correction){
    sections.push('直接创作整片。复杂场景可用 video_append 分批追加新对象，edit 改旧对象。');
    if(settings?.seconds>60||/分镜|分段|多镜头/.test(brief))sections.push('分段时 video_append 可带 shot:{name,from,to}，从0连续追加绝对帧区间。本批对象的 from、to、keys.f 用镜内帧，公式 f 仍是全片帧。跨镜层另批追加且不带 shot。video_check({shot:序号}) 从1起预览本镜和相邻切点，最后须无参数验收整片。');
    sections.push('检查首尾、转折和短暂动作，一次修复 related 关联问题。video_patch 可按 ID 改多层，如 {"patches":[{"id":"a","changes":{"to":30}}]}。keyEdits:[{f:12,x:30}] 仅改已有帧，keys 替换整轨。');
  }
  if(!previous&&!target&&!prior.operation&&!options.local){
    sections.push('pivot:[中心x,中心y]、size:[宽,高]。文字字段在图层顶层，图形用 props.tint。组的 size 仅作布局，底板用独立子层，子层 pivot 仍为绝对坐标。from ≤ keys.f < to。公式写为字符串。画面层可设 blendMode 如 screen、multiply。');
  }
  if(!previous&&!target&&!correction&&!options.local&&!prior.operation){
    const last=Math.round(settings?.seconds*settings?.fps)-1;
    if(Number.isSafeInteger(last))sections.push('AI 自主创作，用户决定审美。省略默认值与重复规格。末帧 f='+last+'，to 最大为 '+(last+1)+'。');
  }
  if(!previous&&!target&&!correction&&!prior.operation&&/(?:浮动|起伏|摆动|往复|波动|周期|呼吸|重复|bounce|float|oscillat)/i.test(brief)){
    sections.push('仅在视觉等价时，规律排列可用 repeat:N，id 含 {i}，坐标公式加引号，逐层独立可编辑。正弦位移 motion.x 或 y 可写 [像素振幅,全程周期数,相邻相位差弧度]，自动采样。例如 "motion":{"y":[12,5,1.2]}。有个体差异时保留独立设计、公式或关键帧，按需指定 steps，逐帧采样用图层帧数减一。');
  }
  if(!target&&(/内置图形|矩形|椭圆|纯色背景/.test(brief)||correction?.includes?.('图层类型')))
    sections.push('图形示例 {"id":"dot","kind":"ellipse","pivot":[80,80],"size":[64,64],"props":{"tint":"#ff88aa"}}。矩形用 rectangle，文字用 kind:text 和 color。radius 是 0–50 的百分比。坐标公式须写成 JSON 字符串。不要用 type、fill 代替。');
  if(options.assertions?.categories.length){
    payload.categories=options.assertions.categories;
    sections.push('按 categories 绑定主体。数量为 1 的类别在该对象或组上设置同名 role，不要创建单成员集合。数量至少为 2 时使用同名 editableSets。子类用 parentId 绑定到各父对象。禁止用装饰或事件结果补足数量。');
  }
  if(intent.user.records?.some(r=>r.shot||r.afterShot))sections.push('根级 shots:[{name,from,to}] 按顺序覆盖全片，禁止跨镜头残留。');
  const scoped=intent.user.records?.filter(r=>r.field!=='brief'&&(!target||!r.object||r.object===target.id));
  if(scoped?.length)payload.requirements=scoped.map(({turn,shot,afterShot,object,range,last,field,value})=>
    ({turn,shot,afterShot,object,range,...(last?{last}:{}),field,value}));
  if(!previous&&!target&&scoped?.some(r=>r.field==='presence'&&r.value==='keep'))
    sections.push('对要求保留的主体，保留真实画面和独立轨道。新建图层时用 name 或 role 明确对应用户原称，不能用无关图层冒充。');
  if(intent.user.previewOnly)sections.push('本次仅试想，输出可预览方案。');
  if(payload.requirements)sections.push('requirements 按轮次排列，后项仅替代相同对象、字段、镜头和区间重叠部分。');
  if(target){
    const parent=previous.objects.find(n=>n.id===target.parentId);
    const {keys,...rest}=target;
    const motion=!options.local?.fields||options.local.fields.includes('keys');
    Object.assign(payload,{target:motion?target:rest,parent,currentFrame:prior.currentFrame,
      part:previous.parts?.[target.part],state:motion?previous.simulation?.objects?.find(n=>n.id===target.id):undefined});
  }else{
    const context=correction?Object.fromEntries(Object.entries(prior).filter(([k])=>
      !['conversation','previousShots','linked'].includes(k))):prior;
    Object.assign(payload,context,{mediaFamilies:correction?undefined:mediaFamilies,components:correction?undefined:components,previous:previous?'previous.json':undefined});

    if(!previous&&!expectedSubjects&&!prior.operation&&!options.local&&(/标题|文字|title|text/i.test(brief)||files.some(f=>f.kind==='image')))sections.push('单标题和单图可简写 objects:[{text},{path,motion}]，自动分层为 vb-title、vb-product。');
    if(prior.edits)sections.push('逐项完成 edits 中仍生效的要求。按 objects 的原 ID 提交全部目标，保留其他属性，不用单目标 delta。');
    if(prior.feedback)sections.push('只为 feedback 所列原有对象增强 effects 或入退场动画，保留原结局、角色和时序。');
    if(prior.drawingTarget)sections.push('颜色由 TSX 绘制。只改 drawingTarget 的绘制颜色，保持 scene.json、其他组件和共享依赖不变。');
    if(prior.structure)sections.push('仅按 structure 指定的 ID 和 action 调整对象。新增对象须用 fresh 中的新 ID。删除时省略被删对象，保留至少一个画面层。移动时明确 parentId，保留原身份。');
    if(prior.operation)sections.push('提交 JSON {objects,simulation}，只重排 operation 指定的这一次事件，sources 数量按 count。未参与对象继续留场，保留结果、时刻、声音和效果。不改变永久规则。可只提交参与轨道和事件，保留原始 ID。');
    else if(!correction&&prior.linked)sections.push('linked 是已有轨道事实，objects 依次为 ID、组件、父级。沿用未要求改变的关系。手工覆盖和已独立轨道由宿主保留。');
  }
  if(resources.length)payload.projectResources=resources;
  if(files.some(f=>f.reference)){
    if(prior.referenceAnalysis){
      payload.referenceAnalysis=prior.referenceAnalysis;
      sections.push('referenceAnalysis 为既有抽帧分析。仅复核本次差异，无变化可省略 references。');
    }
  }
  // Compact only the model input. Compilation and validation use original files.
  if(files.length>=2){
    const compact=files.map(({path,name,reference,required,...facts})=>({
      path,...facts,name:name===path?.split('/').at(-1)?undefined:name,reference:reference||undefined,required:required||undefined
    }));
    const defaults='files 缺省 name 为 path 末段，reference、required 默认 false。';
    if(Buffer.byteLength(JSON.stringify(compact)+defaults)<Buffer.byteLength(JSON.stringify(files))){
      payload.files=compact;
      sections.push(defaults);
      if(compact.length>=12){
        let grouped=groupPaths(compact);
        let explanation='files 中 paths 的每个完整路径都是同 kind 的独立素材。';
        const siblings=directoryGroups(grouped,brief);
        const note='files 中 paths 每项为同 kind 独立素材。将 dir（缺省为空）与每项原样拼接，输出完整 path。';
        if(Buffer.byteLength(JSON.stringify(siblings)+note)<Buffer.byteLength(JSON.stringify(grouped)+explanation)){
          grouped=siblings;
          explanation=note;
        }
        if(Buffer.byteLength(JSON.stringify(grouped)+explanation)<Buffer.byteLength(JSON.stringify(compact))){
          payload.files=grouped;
          sections.push(explanation);
        }
      }
    }
  }
  if(payload.files.some(f=>f.paths))payload.files=compactRuns(payload.files,brief,sections);
  if(payload.mediaFamilies)payload.mediaFamilies=compactFamilies(payload.mediaFamilies,sections);
  if(payload.conversation)payload.conversation=compactTurns(payload.conversation,sections);
  for(const key of ['prohibited','mediaFamilies','components','conversation','previousShots'])
    if(Array.isArray(payload[key])&&!payload[key].length)delete payload[key];
  const items=selectKnowledge({brief,prior,target,previous,expectedSubjects,correction,
    resources:resources.length,reference:files.some(f=>f.reference),prohibited:intent.user.prohibited});
  sections.push('用 video_context 查询当前草稿。大结果按 page 翻页。批量计算用 video_compute，局改用 video_patch。');
  const build=data=>[...new Set([...items.map(item=>item.text),...sections,JSON.stringify(data),correction].filter(Boolean))].join('\n');
  let prompt=build(payload);
  if(options.local&&options.trackIndex&&Buffer.byteLength(prompt)>queryLimits.prompt){
    const reduced=deferTracks(payload,options.trackIndex);
    if(reduced){
      sections.push('deferred 列出未内联的已索引轨道。按 id 和 field 用 video_context 分段读取，支持翻页。保留未修改的键，不要用局部片段替换整轨。');
      prompt=build(reduced);
    }
  }
  if(!options.local&&!target&&!prior.operation&&options.taskIndex&&Buffer.byteLength(prompt)>queryLimits.prompt){
    // The full media index remains accessible to the creation tools.
    const required=files.filter(f=>f.required||f.reference||f.image);
    sections.push('素材索引较长。下列仅为已选项，完整路径和属性通过 video_task({section:"assets",page:1}) 补读。');
    prompt=build({...payload,files:required,mediaFamilies:undefined});
  }
  return prompt;
}

export function creationIssue(error,config,program,folder){
  if(['AUDIO_RECIPE','AUDIO_MIX','GAMEPLAY_EVENTS'].includes(error.issue?.code))return error.issue;
  const related=config.local?[]:relatedIssues(program,config.settings);
  const evidence=related.length?{related}:{};
  if(error.issue?.object&&error.issue.fix)return {shot:program?.name??config.id,...error.issue,...evidence};
  const reason=String(error.message??error).replaceAll(folder,'工程副本').replace(/Bearer\s+\S+|sk-[\w-]+/gi,'[redacted]').slice(0,500);
  const layers=Array.isArray(program?.objects)?program.objects:[];
  const binding=soundIssue(reason,layers);
  if(binding)return binding;
  const object=layers.find(n=>typeof n?.id==='string'&&reason.split(/[^\w:-]/).includes(n.id));
  const time=reason.match(/第\s*(\d+)\s*帧|帧\s+(\d+)/);
  const frame=time?Number(time[1]??time[2]):Number.isSafeInteger(object?.from)?object.from:null;
  const [code,fix]=/冲突|禁止|超出.*修改/.test(reason)?['BRIEF_CONFLICT','按最新要求只修改冲突对象，保留无关轨道']:
    /素材|资源|依赖/.test(reason)?['RESOURCE_BINDING','核对已选路径、类型及依赖，逐层绑定可替换原件']:
    /时长|帧|事件|状态/.test(reason)?['TRACK_TIMING','使用递增绝对帧，检查入点、排他出点和联动目标']:
    /像素|独立|图层|主体|分层|绘制/.test(reason)?['TRACK_BINDING','核对独立 ID、图层树、时间和实际绘制，删除空挂层']:
    ['SCENE_INVALID','检查 scene.json 的格式、规格及组件声明，修正后重新验收'];
  return {code,shot:program?.name||config.id,object:object?.id??null,frame,reason,fix,...evidence};
}
