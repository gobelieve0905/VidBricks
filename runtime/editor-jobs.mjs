import {randomUUID} from 'node:crypto';
import {interactions} from '../src/agent-interactions.mjs';
import {axes} from './src/editions.mjs';

// The lease belongs to the submitting tab, never to a single HTTP request.
// A lost response can be read again from the same cursor without a new turn.
export function editorJobs(){
  const jobs=new Map();
  let active=0,waiting=0;
  function launch({viewer,id,session,action,prompt,frame,model,thinking,scope,engine,direct,settings,version,revision,draftKey,choice},work){
    const job=randomUUID(),controller=new AbortController(),events=[];
    let timer,cursor=0,terminal,wake;
    const notify=()=>wake?.();
    const prompts=interactions(controller.signal,notify);
    function release(){
      clearTimeout(timer);
      jobs.delete(job);
      notify();
    }
    function expire(){
      clearTimeout(timer);
      timer=setTimeout(()=>{
        release();
        if(!terminal)controller.abort(Error('编辑器连接已中断'));
      },180000);
      timer.unref();
    }
    function stop(){
      delete poll.ticket;
      controller.abort(Error('已请求停止'));
      notify();
    }
    async function poll({after=0,command,request,value,viewer:owner,seenQuestion,wait},signal){
      if(owner!==viewer)throw Error('只能从发起任务的窗口访问');
      if(command==='answer')prompts.answer(request,value);
      if(command==='stop')stop();
      // The submitting tab already received the result. Do not serialize the
      // full draft, pictures and event history again just to acknowledge it.
      if(command==='release'&&terminal){
        release();
        return {released:true};
      }
      expire();
      // Leave HTTP connections for replies, saves and media. Extra chats
      // keep the original short polling cadence until a slot is available.
      const watch=wait===true&&!wake&&waiting<3&&!controller.signal.aborted;
      if(watch&&!command&&!terminal&&cursor===after&&seenQuestion===prompts.question()?.id&&!signal?.aborted){
        const {promise,resolve}=Promise.withResolvers();
        wake=resolve;
        waiting++;
        const timeout=setTimeout(resolve,4000);
        signal?.addEventListener('abort',resolve,{once:true});
        try{await promise;}
        finally{
          clearTimeout(timeout);
          signal?.removeEventListener('abort',resolve);
          waiting--;
          wake=undefined;
        }
      }
      const question=terminal?undefined:prompts.question();
      return {cursor,events:events.filter(item=>item.index>after),terminal,
        question:question&&seenQuestion===question.id?{id:question.id}:question,...(watch?{watch:true}:{})};
    }
    // Discovery must not retain the draft, image samples or attachments.
    // A history row needs an identifier independent of both access keys.
    // Neither the job nor the viewer belongs in the project.
    const turnRef=typeof viewer==='string'&&typeof session==='string'?randomUUID():undefined;
    if(turnRef){
      poll.ticket={viewer,job,turnRef,id,session,action,prompt,frame,model,thinking,scope,engine,direct,settings,
        choice:Object.fromEntries(axes.filter(k=>typeof choice?.[k]==='string').map(k=>[k,choice[k]])),
        version,revision,draftKey,started:Date.now()};
    }
    function report(event){
      // A contact sheet can be large. Keep its latest version on reconnect.
      if(event.phase==='stagePreview'){
        const previous=events.findIndex(item=>item.event.phase==='stagePreview');
        if(previous>=0)events.splice(previous,1);
      }
      if(event.phase==='receiving'&&events.at(-1)?.event.phase==='receiving')events.pop();
      events.push({index:++cursor,event});
      if(events.length>128)events.shift();
      notify();
    }
    jobs.set(job,{poll,expire,state:()=>terminal?'updated':prompts.question()?'waiting':'running',close(){release();stop();}});
    expire();
    active++;
    void (async()=>{
      try{terminal={result:await work(controller.signal,report,{...prompts,turnRef})};}
      catch(error){terminal={error:error?.message||String(error)};}
      finally{
        prompts.close();
        active--;
        notify();
        if(jobs.has(job))expire();
      }
    })();
    return turnRef?{job,turnRef}:{job};
  }
  return {
    launch,get busy(){return active>0;},
    pending(viewer,id,hold){
      const wanted=Array.isArray(hold)?new Set(hold):null,items=[];
      for(const job of jobs.values()){
        const ticket=job.poll.ticket;
        if(!ticket||ticket.viewer!==viewer||ticket.id!==id)continue;
        if(wanted){
          if(!wanted.has(ticket.job))continue;
          // A background edition needs a lease, never the answer controls,
          // preview bytes or results belonging to the originating edition.
          job.expire();
          items.push({job:ticket.job,state:job.state()});
        }else items.push({...ticket,state:job.state()});
      }
      return items;
    },
    poll(body,signal){return jobs.get(body.job)?.poll(body,signal);},
    close(){for(const job of jobs.values())job.close();}
  };
}
