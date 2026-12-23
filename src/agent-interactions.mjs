import {randomUUID} from 'node:crypto';

// In-memory only. Only the submitting viewer may poll or answer a question.
// A disconnected or cancelled turn cannot grant a pending permission.
export function interactions(signal){
  const pending=new Map();
  function confirm(request,stop){
    return new Promise((resolve,reject)=>{
      // A cancelled tool must release its own pending question even when the
      // enclosing editor job stays alive for the next tool.
      const active=stop?AbortSignal.any([signal,stop]):signal;
      const id=randomUUID();
      active.throwIfAborted();
      const cancel=()=>{pending.delete(id);reject(active.reason);};
      active.addEventListener('abort',cancel,{once:true});
      pending.set(id,{question:{...request,id},answer(value){
        active.removeEventListener('abort',cancel);
        pending.delete(id);resolve(value);
      }});
    });
  }
  function answer(id,value){
    const item=pending.get(id);
    if(!item)return false;
    const feedback=item.question.design===true&&value?.approved===false&&typeof value.feedback==='string';
    if(!feedback&&value!==null&&typeof value!==(item.question.kind==='confirm'?'boolean':'string'))throw Error('无效的确认内容');
    item.answer(value);
    return true;
  }
  async function handoff(detail,images,stop,ticket,target){
    const value=await confirm({kind:'handoff',detail,images,ticket,target});
    if(typeof value!=='string')throw Error('已取消外部会话交接');
    return {answer:value};
  }
  return {confirm,handoff,answer,question:()=>pending.values().next().value?.question,
    close(){for(const item of pending.values())item.answer(null);}};
}
