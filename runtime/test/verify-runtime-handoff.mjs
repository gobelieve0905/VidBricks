// Exercise the installed implementation without importing client credentials,
// starting a model or sharing files with a live project.
import './offline-environment.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {pathToFileURL} from 'node:url';

const home=process.env.VIDBRICKS_HOME;
const packageRoot=path.resolve(process.argv[2]??path.resolve(import.meta.dirname,'../..'));
const bin=path.join(packageRoot,'bin.mjs');
const load=file=>import(pathToFileURL(path.join(packageRoot,file)).href);
const {createAgentDraft}=await load('src/agent-draft.mjs');
const {proposal}=await load('runtime/src/guard.mjs');
const {schema}=await load('runtime/src/schema.mjs');
const {readJson,saveJson}=await load('src/files.mjs');
const {propertyChanges}=await load('runtime/src/manual-edits.mjs');
const signal=AbortSignal.timeout(120000);
const cases=[
  {brief:'New exhibition',layer:{kind:'text',text:'Gallery',size:[280,84]},manual:{op:'text',value:'Open today'}},
  {brief:'Explain orbital motion',layer:{kind:'ellipse',color:'#44bbcc',size:[88,88]},manual:{op:'position',value:[20,22]}}
];
for(const [index,{brief,layer,manual}] of cases.entries()){
  const root=path.join(home,'project '+index);
  execFileSync(process.execPath,[bin,'init',root,...(process.argv[3]?['--package',path.resolve(process.argv[3])]:[])],{signal});
  const manifest=path.join(root,'vidbricks-project.json'),values=path.join(root,'vidbricks-refine.json');
  const read=()=>({manifest:readJson(manifest),values:readJson(values)});
  const write=doc=>{saveJson(manifest,doc.manifest);saveJson(values,doc.values);};
  const doc=read(),{id,objects}=doc.manifest.compositions[0];
  assert.equal(objects.length,0);
  const task=await createAgentDraft({root,id,doc,signal,prompt:brief,autoSound:false});
  const target='foreground';
  try{
    const scene={objects:[{id:'panel',kind:'rectangle',size:[640,360],color:'#1a3355'},
      {id:target,pivot:[300,160],...layer},{id:'line',kind:'rectangle',size:[128,8],pivot:[320,280],keys:[{f:0,x:-35},{f:70,x:55}]}]};
    await task.execute('video_write',{path:'scene.json',content:JSON.stringify(scene)});
    const {next}=task.snapshot();
    assert(next);
    const hand=proposal(schema(next.manifest),next,id,0,{kind:'selection',ids:[target]},[{id:target,...manual}]);
    assert(hand.next);
    write(hand.next);
  }finally{task.close();}
  const reopened=read(),scope={kind:'selection',ids:['line']};
  const again=await createAgentDraft({root,id,doc:reopened,scope,prompt:'Change only the line',signal});
  try{
    const {revision}=JSON.parse((await again.execute('studio_selection')).content[0].text);
    await again.execute('studio_preview',{revision,operations:[{id:'line',op:'position',value:[42,0]}]});
    const {next}=again.snapshot();
    assert.deepEqual([...new Set(propertyChanges(reopened,next,id).map(c=>c.layer))],['line']);
    write(next);
  }finally{again.close();}
  const video=path.join(home,'output-'+index+'.mp4');
  execFileSync(process.execPath,[bin,'render',video],{cwd:root,signal});
  const probe=JSON.parse(execFileSync('ffprobe',['-v','error','-select_streams','v:0','-show_entries','stream=width,height,nb_frames','-of','json',video]));
  const info=probe.streams[0],scene=read().manifest.compositions[0];
  assert.deepEqual([info.width,info.height,Number(info.nb_frames)],[scene.width,scene.height,scene.timing.duration]);
  console.log(brief,info,fs.statSync(video).size,'bytes, reopened manual edit and isolated follow-up verified');
}
