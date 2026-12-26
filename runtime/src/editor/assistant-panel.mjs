import {aiMessage} from './ai-message.mjs';
import {ui} from '../../../src/language.mjs';
import {setupPanelLayout} from '../../../src/panel-layout.mjs';
import {button,dropdown,el} from './forms.mjs';
import {icon} from './icons.mjs';

export function assistantPanel({get,reserveAssistant},running=()=>false) {
  const toggle=get('assistant'),host=el('div'),shell=el('aside','studioDialog');
  host.id='aiPanel';shell.id='aiSheet';shell.hidden=true;
  const title=ui('Agent 会话','Agent session');
  shell.setAttribute('aria-label',title);
  const head=el('header'),grip=el('strong','',title),picker=dropdown([]);
  head.innerHTML=icon('spark',18);
  picker.id='aiDock';
  const hide=button('',close,'close');
  hide.innerHTML=icon('close');
  hide.setAttribute('aria-label',ui('收起','Collapse'));
  const expand=button('⤢',()=>{
    const wide=host.dataset.expanded!=='true';
    host.dataset.expanded=String(wide);
    expand.ariaPressed=String(wide);expand.textContent=wide?'↙':'⤢';
    picker.hidden=wide;layout();
  });
  expand.id='aiExpand';expand.ariaLabel=expand.title=ui('切换创作工作区','Toggle workspace');
  head.append(grip,expand,picker,hide);
  shell.append(head);host.append(shell);document.body.append(host);
  const layout=setupPanelLayout({host,shell,head,headings:grip,picker,topInset:48,preferredWidth:550,
    key:'vidbricks:editor:ai-layout',reserve:reserveAssistant});
  toggle.setAttribute('aria-controls',shell.id);
  toggle.setAttribute('aria-expanded','false');
  let session;
  function close(){
    if(shell.hidden)return;
    if(running()&&!confirm(ui('收起面板会停止正在生成的任务。确定停止吗？','Closing this panel will stop active tasks. Stop them?')))return;
    session.abort();head.querySelector('.aiSessionBar')?.remove();
    shell.hidden=true;
    shell.replaceChildren(head);
    toggle.setAttribute('aria-expanded','false');
    layout();
  }
  shell.addEventListener('keydown',e=>{
    if(e.key==='Escape'&&!e.defaultPrevented&&!e.isComposing){close();toggle.focus();}
  });
  function open(){
    if(shell.hidden)session=new AbortController();
    const view=new AbortController();
    const lifetime=AbortSignal.any([session.signal,view.signal]);
    const page=el('div','chatPage');
    const main=el('section','dialogBody'),footer=el('footer'),message=el('output','warning');
    message.setAttribute('aria-live','polite');
    const warn=err=>message.textContent=aiMessage(err);
    const safe=fn=>async(...args)=>{try{return await fn(...args);}catch(err){warn(err);}};
    footer.append(message);page.append(main,footer);
    function attach(){
      const old=shell.querySelector('.aiSessions');
      const controls=head.querySelector('.aiSessionBar');
      if(old&&controls)old.prepend(controls);
      shell.replaceChildren(head,page);
      const bar=page.querySelector('.aiSessions>.aiSessionBar');
      grip.textContent=bar?.querySelector('#aiSession')?.textContent||title;
      if(bar)expand.before(bar);
    }
    attach();
    shell.hidden=false;
    toggle.setAttribute('aria-expanded','true');
    layout();
    return {page,attach,main,footer,warn,safe,lifetime,close,dispose:()=>view.abort()};
  }
  return {open,close,visible:()=>!shell.hidden};
}
