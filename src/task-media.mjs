import {listMedia} from '../runtime/media-library.mjs';
import {mediaRole} from '../runtime/production-evidence.mjs';

export function taskMedia(root,manifest,task,input={}){
  const brief=task.prompt??'';
  const refs=new Set(task.references??input.references?.map(r=>r.path));
  const files=listMedia(root,manifest,{fonts:true}).map(f=>({...f,reference:refs.has(f.path),required:task.required?.includes(f.path)??false}));
  for(const file of files)if(file.reference||file.required)file.role=mediaRole(file,brief);
  return files;
}
