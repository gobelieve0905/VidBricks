import {publicText} from './agent-connection.mjs';
import {askPages,choiceQuestion} from './agent-questions.mjs';

// Pi emits structured tool arguments before the extension opens its RPC
// dialogs. Accept only the matching numbered question, never a confirmation.
// Keep prepared answers local to this tool call and discard on any mismatch.
export function piQuestionnaire(args){
  const items=args?.questions;
  if(!Array.isArray(items)||!items.length)return;
  const pages=[];
  for(const q of items){
    if(!q||typeof q.question!=='string'||!q.question.trim()||!Array.isArray(q.options)||!q.options.length||
      q.options.some(o=>!o||typeof o.description!=='string')||q.isSecret)return;
    const page=choiceQuestion(q,{multiple:q.multiSelect===true,allowOther:true});
    if(!page||new Set(page.choices).size!==page.choices.length)return;
    page.descriptions=q.options.map((o,i)=>[page.descriptions[i],publicText(o.preview)].filter(Boolean).join('\n'));
    pages.push(page);
  }
  let index=0,values,custom;
  return async(ctx,e)=>{
    const q=items[index],page=pages[index];
    if(!q)return;
    const title=(q.header?'['+q.header+'] ':'')+q.question;
    const lines=q.options.map((o,i)=>(i+1)+'. '+o.label+' — '+o.description);
    const listed=title+'\n\n'+lines.join('\n')+'\n\n';
    if(custom!==undefined){
      if(e.method!=='input'||!e.title?.startsWith(listed)||e.placeholder)return;
      const value=custom;
      custom=undefined;index++;
      return {value};
    }
    if(page.multiple){
      if(e.method!=='input'||!e.title?.startsWith(listed)||e.placeholder!=='1,3; custom answer')return;
    }else if(e.method!=='select'||!(e.title===title||q.options.some(o=>o.preview)&&e.title?.startsWith(title+'\n\n'))||
      !Array.isArray(e.options)||e.options.length!==lines.length+1||!lines.every((s,i)=>s===e.options[i])||
      !e.options.at(-1)?.startsWith((lines.length+1)+'. '))return;
    values??=await askPages(ctx,pages);
    if(!values||ctx.requestSignal.aborted)return {cancelled:true};
    const answer=values[index];
    if(page.multiple){
      if(!Array.isArray(answer)||!answer.length)return {cancelled:true};
      const ids=[],extra=[];
      for(const v of answer){
        const i=page.choices.indexOf(v);
        if(i<0)extra.push(v);else ids.push(i+1);
      }
      index++;
      return {value:ids.join(',')+(extra.length?'; '+extra.join('; '):'')};
    }
    const i=page.choices.indexOf(answer);
    if(i<0){custom=answer;return {value:e.options.at(-1)};}
    index++;
    return {value:e.options[i]};
  };
}
