import {z} from 'zod';

const ids=z.array(z.string()).min(1).optional();
const rows=z.array(z.record(z.string(),z.unknown())).optional();
export const layerLocation={composition:z.string().optional(),frame:z.number().int().optional()};
export const layerOptions={summary:z.boolean().optional(),query:z.string().max(200).optional(),offset:z.number().int().nonnegative().optional(),limit:z.number().int().min(1).max(100).optional()};
export const layerFile={workFile:z.string().optional(),fileRevision:z.string().optional()};
export const layerChange={
  revision:z.string(),
  scope:z.object({kind:z.enum(['all','selection','range','shot']),ids,targets:ids,
    from:z.number().int().optional(),to:z.number().int().optional()}).strict().optional(),
  ids,target:z.string().optional(),inheritTime:z.boolean().optional(),
  action:z.enum(['up','down','front','back','above','below','inside','out','group','delete']).optional(),
  operations:z.array(z.object({id:z.string(),op:z.string(),value:z.unknown()})).optional(),
  layers:rows,components:rows,drawings:z.record(z.string(),z.string()).optional()
};
export const layerHelp='A workFile under work/ can supply the edit JSON (operations, layers, components, drawings or arrangement) from video_run. Keep scope, revision and candidate outside the file. Optional fileRevision checks the selected bytes. Use local.scale, local.scaleX and local.scaleY plus local.opacity in percent (100 = normal). Top-level scale and alpha are world multipliers. For scoped edits use scope:{kind:"selection",ids:[...]} or {kind:"range",targets:[...],from,to} (exclusive end). Add layers with anchor ID, kind rectangle/ellipse/text/drawing, name, x/y/width/height in percent, optional replace. Use color for shapes and text. For private drawings use a new component name, components and drawings:{"drawings/art.tsx":"..."}.';
const candidate=z.string().min(1).optional();
export const windowLocation={project:z.string(),windowId:z.string().optional()};
export const windowObservation={...windowLocation,composition:z.string().optional(),candidate,original:z.boolean().optional()};
const selector={...windowLocation,...layerLocation,candidate};
const change={...selector,...layerChange,changesOnly:z.boolean().optional()};
export const windowLayerTools={
  projects:[{},'List open projects and editing windows.'],
  selection:[{project:z.string().optional(),windowId:z.string().optional(),candidate},'Read the current playhead, selection IDs, composition, window and revision. Optional candidate reads the corresponding preview. With one open window no names are needed. Pass its scope and revision to studio_preview.'],
  layers:[{...selector,...layerOptions,selectedOnly:z.boolean().optional()},
    'Read the live unsaved draft, revision and selection. Query by ID/name or selectedOnly:true to get selection scope. Bound selection tasks default to selected rows. selectedOnly:false requests all. Continue with offset:next. Include candidate from studio_preview to inspect that version.'],
  preview:[{...change,...layerFile},'Preview without applying. '+layerHelp+' Returns candidate for video_frames, video_pick and video_audio. Pass the same base revision and latest candidate to refine it, omit candidate to restart. Bound tasks default to changed rows for property edits. changesOnly:false returns all rows.'],
  apply:[change,'Apply revision and candidate from studio_preview as one undoable change after the task questions are answered. The project-local MCP path saves a recoverable checkpoint first. Alternatively repeat exactly one original preview request.']
};

// Keep image blocks out of the JSON receipt for all clients.
export function windowLayerReply(data){
  const {observations,...info}=data;
  const reply=observations?info:data;
  return {content:[{type:'text',text:JSON.stringify(reply)},...observations??[]],
    details:observations?{watch:info.watch,candidate:info.candidate}:{}};
}
