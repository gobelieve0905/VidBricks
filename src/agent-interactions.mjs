import {randomUUID} from 'node:crypto';

// In-memory only. Only the submitting viewer may poll or answer a question.
// A disconnected or cancelled turn cannot grant a pending permission.
export function interactions(signal,changed=()=>{}){
  const pending=new Map();
  function confirm(request,stop){
    return new Promise((resolve,reject)=>{
      // A cancelled tool must release its own pending question even when the
      // enclosing editor job stays alive for the next tool.
      const active=stop?AbortSignal.any([signal,stop]):signal;
      const id=randomUUID();
      active.throwIfAborted();
      const cancel=()=>{pending.delete(id);reject(active.reason);changed();};
      active.addEventListener('abort',cancel,{once:true});
      pending.set(id,{question:{...request,id},answer(value){
        active.removeEventListener('abort',cancel);
        pending.delete(id);resolve(value);changed();
      }});
      changed();
    });
  }
  confirm.supportsPages=true;
  function validAnswer(q,value){
    const valid=v=>typeof v==='string'&&v.trim().length>0&&(!q.choices?.length||q.allowOther||q.choices.includes(v));
    if(q.pages)return Array.isArray(value)&&value.length===q.pages.length&&q.pages.every((page,i)=>validAnswer(page,value[i]));
    if(q.decisions)return q.decisions.some(d=>d.id===value);
    if(q.kind==='confirm')return typeof value==='boolean';
    if(q.multiple)return Array.isArray(value)&&value.length>0&&value.every(valid);
    return q.choices?.length?valid(value):typeof value==='string';
  }
  function answer(id,value){
    const item=pending.get(id);
    if(!item)return false;
    const feedback=item.question.design===true&&value?.approved===false&&typeof value.feedback==='string';
    const q=item.question;
    if(value!==null&&!feedback&&!validAnswer(q,value))throw Error('无效的确认内容');
    item.answer(value);
    return true;
  }
  async function handoff(detail,images,stop,ticket,target){
    const value=await confirm({kind:'handoff',detail,images,ticket,target},stop);
    if(typeof value!=='string')throw Error('已取消外部会话交接');
    return {answer:value};
  }
  return {confirm,handoff,answer,question:()=>pending.values().next().value?.question,
    close(){for(const item of pending.values())item.answer(null);}};
}
