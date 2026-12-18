import {ui} from '../../../src/language.mjs';
import {setupPanelLayout} from '../../../src/panel-layout.mjs';
import {button,dropdown,el} from './forms.mjs';
import {icon} from './icons.mjs';

export function assistantPanel({get,reserveAssistant}) {
  const toggle=get('assistant'),host=el('div'),shell=el('aside','studioDialog');
  host.id='aiPanel';shell.id='aiSheet';shell.hidden=true;
  const title=ui('AI 创作与改稿','AI studio');
  shell.setAttribute('aria-label',title);
  const head=el('header'),grip=el('strong','',title),picker=dropdown([]);
  head.innerHTML=icon('spark',18);
  picker.id='aiDock';
  const hide=button('',close,'close');
  hide.innerHTML=icon('close');
  hide.setAttribute('aria-label',ui('收起','Collapse'));
  head.append(grip,picker,hide);
  shell.append(head);host.append(shell);document.body.append(host);
  const layout=setupPanelLayout({host,shell,head,headings:grip,picker,topInset:56,
    key:'vidbricks:editor:ai-layout',reserve:reserveAssistant});
  toggle.setAttribute('aria-controls',shell.id);
  toggle.setAttribute('aria-expanded','false');
  let session;
  function close(){
    if(shell.hidden)return;
    session.abort();
    shell.hidden=true;
    shell.replaceChildren(head);
    toggle.setAttribute('aria-expanded','false');
    layout();
  }
  shell.addEventListener('keydown',e=>{
    if(e.key==='Escape'&&!e.defaultPrevented&&!e.isComposing){close();toggle.focus();}
  });
  function open(){
    session=new AbortController();
    const main=el('section','dialogBody'),footer=el('footer'),message=el('output','warning');
    message.setAttribute('aria-live','polite');
    const warn=err=>message.textContent=err?.message??err??'';
    const safe=fn=>async(...args)=>{try{await fn(...args);}catch(err){warn(err);}};
    footer.append(message);shell.append(main,footer);
    shell.hidden=false;
    toggle.setAttribute('aria-expanded','true');
    layout();
    return {main,footer,warn,safe,lifetime:session.signal,close};
  }
  return {open,close,visible:()=>!shell.hidden};
}
