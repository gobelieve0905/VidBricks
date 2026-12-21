import {runAgent} from './agents.mjs';
import {createWithAgent} from './agent-task.mjs';

// Small structured utilities (e.g. translating existing copy) use the same
// chosen native connection. No provider request, prompt repair or model retry.
export async function requestAgentText(args,view){
  args={...args,structuredReply:true};
  if(view?.doc?.manifest?.runtimeVersion===1&&view.doc.manifest.compositions?.some(c=>c.id===view.id)){
    const {id,doc,frame,scope,choice}=view;
    const selection=view.selection??scope?.ids??scope?.targets??(view.target?[view.target]:undefined);
    const references=(view.references??[]).map(ref=>typeof ref==='string'?ref:ref?.path).filter(Boolean);
    return (await createWithAgent(args,{id,doc,frame,scope,selection,choice,references,readOnly:true})).answer;
  }
  return (await runAgent(args)).answer;
}
