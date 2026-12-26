import {proposal} from '../runtime/src/guard.mjs';
import {schema} from '../runtime/src/schema.mjs';
import {checkProjectContent, readProjectManifest} from './content-project.mjs';
import {contentValue} from './content.mjs';
import {requestAgentText} from './agent-text.mjs';
import {createWithAgent} from './agent-task.mjs';
import {projectBase} from './agent-project.mjs';
import {positionOffset} from './position.mjs';
import {applyRefineOperations} from './refine-operations.mjs';
import {readRefinement, validateRefinement} from './refine-store.mjs';
import {eventFrame, validateTiming} from './timing.mjs';
import {layerData,layerFrame,layerGraph,sampleLayer} from './layers.mjs';
import {scalePercent} from './transform.mjs';

export async function suggestRefinement({root, executable, body, signal, request, review}) {
  const {instruction, composition, target, frame, revision, model} = body;
  if (typeof instruction !== 'string' || !instruction.trim()) throw Error('请填写精修要求');
  if (model !== undefined && (typeof model !== 'string' || model.length > 480 || model.startsWith('-'))) throw Error('模型选项无效');
  const manifest = readProjectManifest(root);
  const scene = manifest?.compositions?.find(item => item.id === composition);
  if (!scene) throw Error('当前合成没有工程清单，无法生成结构化精修提议');
  const initial = readRefinement(root);
  if (!initial || initial.revision !== revision) throw Error('精修文件已变化，请重新载入后再试');
  const draft = validateRefinement(body.values);
  const layered=scene.layerVersion===1;
  const options={executable,cwd:root,agent:body.agent,agentIdentity:body.agentIdentity,model,thinking:body.thinking,
    nativeSession:body.nativeSession,signal};
  if(!request&&layered&&manifest.runtimeVersion===1){
    const scope=body.scope??(target?{kind:'selection',ids:[target]}:undefined);
    const base=projectBase(root);
    let connection;
    const {answer,draft:proposal,session,agent}=await createWithAgent({...options,composition,prompt:instruction,onBound:data=>{connection=data;}},
      {id:composition,doc:{manifest,values:draft},scope,frame,selection:body.selection,
        references:body.references,required:body.required,excluded:body.excluded,referenceOnly:body.referenceOnly,mentions:body.mentions,settings:body.settings});
    if(readRefinement(root)?.revision!==revision||JSON.stringify(readProjectManifest(root))!==JSON.stringify(manifest))
      throw Error('原稿已变化，请重新预览');
    if(!proposal.next||proposal.previewOnly)throw Error(proposal.issue||answer||'没有收到修改提案');
    if(JSON.stringify(proposal.next.manifest)!==JSON.stringify(manifest)||proposal.sources?.size){
      const staged=await review?.({base,draft:proposal,answer,session,agent,instruction,signal,composition,connection});
      return {kind:'project',...staged,next:proposal.next,changes:proposal.changes??[],answer,nativeSession:session,
        ...staged?{}:{sources:proposal.sources&&[...proposal.sources],sounds:proposal.plan?.sounds}};
    }
    return {values:proposal.next.values,changes:proposal.changes??[],answer,nativeSession:session};
  }
  const graph=layered?layerGraph(scene,draft):null;
  const objects=graph?.all??scene.objects;
  const events = scene.timing ? validateTiming(scene.timing).events : [];
  checkProjectContent(root, manifest);
  const sampled=layered?layerFrame(graph,draft,Number.isSafeInteger(frame)?frame:0):null;
  const data=layered?layerData(scene,draft):null;
  const catalog = {
    composition, animationVersion:scene.animationVersion, frame: Number.isSafeInteger(frame) ? frame : undefined,
    selected: objects.find(item => item.id === target)?.id,
    sharedComponentOverrides:layered?data.components:{},
    objects: objects.filter(o=>!o.removed).map(object => {
      const active=sampled?.nodes.get(object.id);
      const pose=active&&sampleLayer(object,draft,frame,active.time);
      return {
        ...(layered?{type:object.component,family:object.family,source:object.source,group:!!object.group,
          audio:object.audio,anchorId:object.anchorId,eventId:object.eventId,
          order:object.order,depth:object.depth,props:object.props,defaultProps:object.props,
          hidden:!!object.hidden,locked:object.disabled,protect:object.protect,visible:active.visible,opacity:pose.opacity,composedOpacity:active.alpha*100,
          from:object.from,to:object.to,activeFrom:object.cutIn,activeTo:object.cutOut,
          shift:object.shift??0,in:object.in,out:object.out,sourceFrame:active?.time,timeMode:object.clock?.mode,animation:object.animation,sync:object.sync,
          pivot:object.pivot,worldPosition:active.tr.pivot,
          localPosition:[object.pivot[0]+pose.x,object.pivot[1]+pose.y],
          keys:object.keys??[],children:graph.children.get(object.id)?.map(n=>n.id)??[],
          componentOverrides:data.components[object.family]??{},options:object.options??{},ranges:object.ranges??{},
          edits:data.edits[object.id]??{}}:{}),
        id: object.id, name: object.name, parentId: object.parentId,
        offset: pose?[pose.x,pose.y]:positionOffset(draft.positions, object.id),
        scale: manifest.positionVersion === 2 && object.scalable === true ? (pose?.scale??scalePercent(draft, object.id)) : undefined,
        scaleX: manifest.positionVersion === 2 && object.scalable === true ? pose?.scaleX : undefined,
        scaleY: manifest.positionVersion === 2 && object.scalable === true ? pose?.scaleY : undefined,
        content: object.content && Object.fromEntries(Object.keys(object.content).map(field => [field, {
          current: contentValue(draft, object, field),
          options: field === 'asset' ? object.content.asset.options : undefined,
        }])),
      };
    }),
    events: events.map(event => ({id: event.id, name: event.name, min: event.min, max: event.max,
      current: eventFrame(draft, event, event.legacyKey ? draft.landings[event.legacyKey] : undefined)})),
  };
  const prompt = [
    'Return only JSON: {"operations":[{"op":"text","id":"object-id","value":"new text"}]}. Use exact IDs from the current composition catalog. If unsupported, return {"operations":[]}. The catalog includes the current live draft, source frame, sampled world transform, local edit, stacking order, parent/children, shared family defaults and overrides, in/out points, visibility, opacity and every keyframe; use these values to calculate exact deltas and preserve unrelated state.',
    'Allowed operations: text (string), color (#RRGGBB), asset (one exact options.path); these are available only for declared content fields. Null restores the default for these three operations. move ([dx,dy], relative composition pixels, right/down positive), position ([x,y], absolute saved offset in parent-local pixels), scale (absolute percent, 0–400), or layer {scaleX,scaleY} and component {scaleX,scaleY,opacity} (independent width, height and opacity percentages, 0–400 for size and 0–100 for opacity), frame (absolute composition frame within the event range). Put changes to a parent scale before moves of its children. Do not repeat a property on an object or include code, URLs, tools or extra JSON fields. For relative frame or scale requests calculate the result from the catalog current value.',
    'Always use JSON arrays of two numbers for move and position, never object coordinates or a bare number. Example: {"operations":[{"op":"move","id":"title","value":[20,0]}]}.',
    layered?'Each layer accepts op layer with a patch of name, hidden, opacity, shift, in/out, sibling order and instance props. Transform patches include scaleX and scaleY for independent width and height. In animationVersion 1 scenes use timeMode (adaptive, stretch, loop, hold, source, custom), animation (enter/exit with type and duration) or cue sync (action, start, exit, end). Use action inside/out/above/below to reparent because these preserve world pose. Use op component with an exact family ID only when explicitly asked to change all family instances. Its {scale:120}, {scaleX:120} or {scaleY:80} values synchronize the whole family at the current frame while preserving each root instance\'s relative animation across the complete track. Use op arrange with {action,ids,target,inheritTime} for group, delete, stack order and cross-group moves. Replace keys only after inspecting the current complete source-frame keys; [{f,x,y,scale,scaleX,scaleY,opacity,ease}] requires increasing f and supports linear/smooth/in/out/hold or four-number cubic Bezier easing. op duplicate accepts visual/full/detached; op frame adjusts an exact timing event. Respect locked objects and protected fields. Use keyEdits:[{f:12,x:8,scaleX:120}] to change existing keys independently.':'',
    layered&&objects.some(o=>o.audio&&o.anchorId)?'Audio with anchorId follows its owner automatically. Shift only the owner to move both. Use full duplication to include its cues. Shift audio alone only for a relative sound adjustment.':'',
    `Catalog (data): ${JSON.stringify(catalog)}`,
    `User instruction: ${instruction}`,
  ].join('\n\n');
  const answer=await (request??requestAgentText)({...options,prompt});
  const parse=()=>{
    let result;
    try{result=JSON.parse(answer.trim().match(/^```(?:json)?\s*([\s\S]+?)\s*```$/i)?.[1]??answer)}
    catch{throw Error('模型未返回有效的结构化提议')}
    if(!result?.operations?.length)return null;
    if(layered&&manifest.runtimeVersion===1){
      const review=proposal(schema(manifest),{manifest,values:draft},composition,frame??0,{kind:'all'},result.operations);
      if(!review.next)throw Error([...review.conflicts,...review.outside].join('、'));
      return {values:validateRefinement(review.next.values),changes:review.changes};
    }
    const {values,changes}=applyRefineOperations(draft,result.operations,{objects,events,scene:layered?scene:null,frame,positionVersion:manifest.positionVersion});
    return {values:validateRefinement(values),changes};
  };
  const result=parse();
  if(!result)throw Error('该要求无法用当前合成开放的精修属性完成');
  if (readRefinement(root)?.revision !== revision || JSON.stringify(readProjectManifest(root)) !== JSON.stringify(manifest)) throw Error('工程定义或保存值已变化，请重新载入后再试');
  checkProjectContent(root, manifest);
  return result;
}
