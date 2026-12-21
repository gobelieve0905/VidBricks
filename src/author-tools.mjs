import {z} from 'zod';

// One JSON schema for the app, the two MCP servers and the CLI.
const text=z.string().optional(),strings=z.array(z.string()).optional();
export const authorTools={
  video_workspace:['Manage private work/ files. status lists available languages. capture saves a zero-based frame (source: draft or original asset path). view returns one path or a list of paths for side-by-side comparison. output pages through the last run. script reads its source.',
    {action:z.enum(['status','list','read','write','view','capture','remove','output','script']),path:text,paths:strings,content:text,source:text,
      frame:z.number().int().nonnegative().optional(),fileRevision:text,page:z.number().int().positive().optional()}],
  video_run:['Run a script (source or work/ path), or media command (args only), in isolation. Select original project paths via assets. JS/TS support await vb.readText(path), vb.writeText(path,text), vb.readBytes, vb.writeBytes, vb.list, vb.args and top-level return. See video_guide workspace.',
    {language:z.enum(['javascript','typescript','python','ffmpeg','ffprobe']),path:text,source:text,args:strings,assets:strings}],
  video_stage_file:['Stage a UTF-8 work/ file as scene.json (top-level objects, media use path, opacity/scale in percent) or a drawings/ module through the regular draft writer. Use optional fileRevision from list and sceneRevision from status or video_run. Frame revision is for review only.',
    {path:z.string(),target:z.string(),fileRevision:text,sceneRevision:text}]
};
