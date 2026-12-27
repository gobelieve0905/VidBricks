import {aiMessage} from './ai-message.mjs';
import {ui} from '../../../src/language.mjs';
import {setupPanelLayout} from '../../../src/panel-layout.mjs';
import {button,dropdown,el,imeKey} from './forms.mjs';
import {icon} from './icons.mjs';

export function assistantPanel({get,reserveAssistant},onCollapse) {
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
  const initialTitle=toggle.title;
  const notice=el('span','aiNotice');
  notice.setAttribute('role','status');
  toggle.append(notice);
  function activity(state,away){
    const label=state==='waiting'?ui('等待你的回复','Waiting for your reply'):
      state==='running'?ui('任务进行中','Working'):state==='updated'?ui('会话有更新','Chat updated'):'';
    if(state)toggle.dataset.activity=state;else delete toggle.dataset.activity;
    const text=away?away+' · '+label:label;
    if(notice.textContent!==text)notice.textContent=text;
    toggle.title=text?'Agent · '+text:initialTitle;
    hide.title=state==='running'||state==='waiting'?ui('收起，任务继续运行','Collapse and keep working'):hide.ariaLabel;
  }
  function detachBar(){
    const old=shell.querySelector('.aiSessions');
    const controls=head.querySelector('.aiSessionBar');
    if(old&&controls)old.prepend(controls);
  }
  function close(){
    if(shell.hidden)return;
    const focused=shell.contains(document.activeElement);
    detachBar();
    // The active textarea loses its scroll position once detached.
    onCollapse();
    shell.hidden=true;
    shell.replaceChildren(head);
    toggle.setAttribute('aria-expanded','false');
    layout();
    if(focused)toggle.focus({preventScroll:true});
  }
  shell.addEventListener('keydown',e=>{
    if(e.key==='Escape'&&!e.defaultPrevented&&!imeKey(e)){e.preventDefault();close();}
  });
  function open(){
    const view=new AbortController();
    const lifetime=view.signal;
    const page=el('div','chatPage');
    const main=el('section','dialogBody'),footer=el('footer'),message=el('output','warning');
    message.setAttribute('aria-live','polite');
    const warn=err=>message.textContent=aiMessage(err);
    const safe=fn=>async(...args)=>{try{return await fn(...args);}catch(err){warn(err);}};
    footer.append(message);page.append(main,footer);
    function attach(){
      detachBar();
      shell.replaceChildren(head,page);
      const bar=page.querySelector('.aiSessions>.aiSessionBar');
      grip.textContent=bar?.querySelector('#aiSession')?.textContent||title;
      if(bar)expand.before(bar);
      if(shell.hidden){
        shell.hidden=false;
        toggle.setAttribute('aria-expanded','true');
        layout();
      }
    }
    attach();
    return {page,attach,main,footer,warn,safe,lifetime,close,dispose:()=>view.abort()};
  }
  return {open,close,activity,visible:()=>!shell.hidden};
}
