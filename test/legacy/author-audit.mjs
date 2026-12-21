import fs from 'node:fs';
import path from 'node:path';
import {hash,saveJson} from '../../src/files.mjs';
import {readWorkspace} from '../../src/project-workspace.mjs';
import {runAudit,reviewField} from '../../src/production-transport.mjs';
import {inCopy,readLocal} from '../../runtime/trial.mjs';
import {readDrawings} from '../../runtime/generated-art.mjs';

const revision=root=>hash(JSON.stringify([readWorkspace(root,'scene.json'),readDrawings(root),
  readLocal(path.join(root,'.studio.json')),readWorkspace(root,'vidbricks-project.json'),readWorkspace(root,'vidbricks-refine.json')]));

// A long audit owns a frozen snapshot. Only a matching receipt may be
// published, never normalized scene bytes from a background worker.
export async function authorAudit(root,store,args,signal,update,memo,ledger){
  const config=readLocal(path.join(root,'.studio.json'));
  if(config?.selection){
    if(args.shot||args.review)throw Error('选区按 frames 取帧检查，不接受整片复核');
    const {requestObservation}=await import('./observation-channel.mjs');
    const {refresh,review,shot,...input}=args;
    return requestObservation('video_check',input,signal);
  }
  if(args.frames)throw Error('请用 video_frames 指定合成或素材帧');
  if(args.render===false){
    if(args.review||args.shot||args.ticket||args.background)throw Error('结构检查不接受复核、镜头或后台参数');
    const raw=readLocal(path.join(root,'scene.json'));
    if(!raw)throw Error('请先写入 scene.json');
    const {prepareDraft}=await import('../../runtime/creation-draft.mjs');
    let warnings;
    if(!config.local){
      const {compileScene}=await import('../../runtime/agent-scene.mjs');
      const {unitWarnings}=await import('../../runtime/requirement-evidence.mjs');
      const {program}=prepareDraft(raw,config,{local:config.adEdit});
      const manifest=JSON.parse(readWorkspace(root,'vidbricks-project.json'));
      const {scene}=compileScene(program,{...config,deferReferenceAnalysis:true},manifest.resources?.portable);
      warnings=unitWarnings(scene,{});
    }
    const details={status:config.local?'pending':'structure',revision:revision(root),final:false,warnings};
    return {content:[{type:'text',text:JSON.stringify(details)}],details};
  }
  const key=revision(root);
  const {checkWorkspace}=await import('../../runtime/agent-review.mjs');
  const check=(folder,stop,progress)=>checkWorkspace(folder,stop,args.shot,true,progress,memo,ledger,reviewField.optional().parse(args.review));
  return runAudit(store,key,args,signal,async (stop,progress)=>{
    if(!args.background)return check(root,stop,update);
    const doc={manifest:JSON.parse(readWorkspace(root,'vidbricks-project.json')),values:JSON.parse(readWorkspace(root,'vidbricks-refine.json'))};
    const files=readDrawings(root);
    const meta=new Map(['scene.json','.studio.json','.research.json','.inspected.json']
      .map(name=>[name,readLocal(path.join(root,name))]));
    if(revision(root)!==key)throw Error('检查启动前工作稿已变化');
    return inCopy(root,doc,async folder=>{
      stop.throwIfAborted();
      for(const [name,value] of meta)if(value!==undefined)saveJson(path.join(folder,name),value,0);
      for(const [name,source] of Object.entries(files)){
        fs.mkdirSync(path.dirname(path.join(folder,name)),{recursive:true});
        fs.writeFileSync(path.join(folder,name),source,{flag:'wx'});
      }
      const result=await check(folder,stop,progress);
      stop.throwIfAborted();
      if(revision(root)!==key)throw Error('检查期间候选已变化，请重新检查');
      if(!args.shot&&!config.local&&!result.isError){
        const receipt=readLocal(path.join(folder,'.inspected.json'));
        if(receipt)saveJson(path.join(root,'.inspected.json'),receipt,0);
      }
      return result;
    },config.files.map(f=>f.path));
  });
}
