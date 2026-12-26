import {z} from 'zod';
import {observationTools} from './agent-observe.mjs';

// One JSON schema for the app, the two MCP servers and the CLI.
const text=z.string().optional(),strings=z.array(z.string()).optional();
const {maxEdge,crop,layer}=observationTools.video_frames.schema.shape;
export const authorTools={
  video_workspace:['Optional design review. present: show one or more work/ PNG, JPEG, WebP designs or WAV audio previews via paths, or render a work/ scene JSON file via path + frames (also available for private view). Set outcomes [{goal,kind}] for user-requested visual, change or audio results before editing. Await explicit user approval. Only if awaiting_user, present the media in chat and relay approval with acknowledge + designRevision. watch: frames plus optional crop, layer, maxEdge to return actual draft frames on each source write. unwatch stops it. Private work/ files. search: literal query, optional path. edit: path + unique before + after. capture: path + source (draft or asset) + frame (zero-based), optional crop, layer, maxEdge, pin. pin/unpin a captured path. view: path or paths side by side. script/output: last run. checkpoint: optional label. history lists IDs. diff/restore: checkpoint ID (work files only). compare: path vs current target before staging.',
    {action:z.enum(['status','list','read','write','view','present','acknowledge','capture','remove','output','script','search','edit','checkpoint','history','diff','restore','compare','pin','unpin','watch','unwatch']),
      path:text,paths:strings,offset:z.number().int().nonnegative().optional(),designRevision:text,
      outcomes:z.array(z.object({goal:z.string().trim().min(1),kind:z.enum(['visual','change','audio']).optional()}).strict()).optional(),
      content:text,source:text,query:text,before:text,after:text,target:text,label:z.string().max(160).optional(),checkpoint:text,
      frame:z.number().int().nonnegative().optional(),fileRevision:text,page:z.number().int().positive().optional(),
      frames:z.array(z.number().int().nonnegative()).min(1).optional(),candidate:text,original:z.boolean().optional(),maxEdge,crop,layer,pin:z.boolean().optional()}],
  video_run:['Run an isolated script (source or work/ path) or media command (args only). video_workspace status lists detected host languages. Client tools have separate permissions. Project media are available read-only under assets/ by default. Pass assets to deliberately limit the mounted set. JS/TS support relative static imports of work/ .js/.ts modules, await vb.readText(path), vb.writeText(path,text), vb.readBytes, vb.writeBytes, vb.list, vb.args and top-level return. See video_guide workspace.',
    {language:z.enum(['javascript','typescript','python','ffmpeg','ffprobe']),path:text,source:text,args:strings,assets:strings}],
  video_stage_file:['Stage a work/ file as scene.json (top-level objects, media use path, opacity/scale in percent) or a drawings/ module. See video_task for current staging scope. Stale outputs are blocked. Use video_workspace compare and reconcile changes first. Only pass its conflictToken for a deliberate replacement. Optional fileRevision and sceneRevision are not frame revisions.',
    {path:z.string(),target:z.string(),fileRevision:text,sceneRevision:text,conflictToken:text}]
};
