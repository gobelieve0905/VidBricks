import {hash} from '../../src/files.mjs';
import {pictureTool,writeTool,checkTool,failureCause} from '../../src/agent-feedback.mjs';

// Different assets are not a remedy for a selector error. Different actual
// decode failures, however, must not suppress useful exploration.
export function toolGuard({author=false}={}){
  let consecutive;
  const failures=new Map(),started=new Map();
  const handle=e=>{
    const {toolName:name,toolCallId:id,result:r={}}=e;
    if(e.type==='tool_execution_start'){if(id)started.set(id,e.args);return;}
    if(e.type!=='tool_execution_end')return;
    const args=started.get(id)??e.args;
    started.delete(id);
    // A changed argument or an intervening successful result is a new
    // attempt by the author. Never pool distinct frame choices or crops.
    if(author&&!e.isError&&!r.isError){consecutive=undefined;failures.clear();}
    if(!author&&checkTool(name))return; // Legacy stages have a separate revision guard.
    if(!e.isError&&!r.isError){
      if(writeTool(name)&&r.details?.written?.length)failures.clear();
      else if(pictureTool(name)&&r.content?.some(b=>b.type==='image'))failures.delete('frames');
      else failures.delete(name);
      return;
    }
    const bucket=pictureTool(name)?'frames':name;
    const cause=failureCause(name,r);
    const key=!author&&cause==='frame-selector'?cause:cause+'#'+hash(JSON.stringify([name,args??{}]));
    if(author&&key!==consecutive){failures.clear();consecutive=key;}
    const group=failures.get(bucket)??new Map();
    failures.set(bucket,group);
    const n=(group.get(key)??0)+1;
    group.set(key,n);
    const reason=String(r.content?.find?.(x=>x.type==='text')?.text??'').replace(/Bearer\s+\S+|sk-[\w-]+/gi,'[redacted]').slice(0,190);
    return {n,reason,stop:n>=4,message:name+' 同类错误已重复 '+n+' 次。'+reason};
  };
  handle.reset=()=>{failures.clear();started.clear();consecutive=undefined;};
  return handle;
}
