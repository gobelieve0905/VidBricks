import {imeKey,submitKey} from '../../../src/keyboard.mjs';

const mac=/Mac|iPhone|iPad/.test(navigator.platform);
export const shortcutText=key=>mac?key:key.replaceAll('⇧⌘','Ctrl+Shift+').replace(/⌘(?=[A-Z0-9])/g,'Ctrl+').replaceAll('⌘','Ctrl');

// Read live controls when opening. Layer actions are rebuilt on selection changes,
// so the palette always uses the same availability and handlers as the toolbar.
export function mountCommands(get,controls,occupied){
  const dialog=get('commands'),input=get('query'),results=get('results');
  let matches=[],index;
  function highlight(next){
    if(!matches.length)return;
    index=(next+matches.length)%matches.length;
    for(const [i,row] of [...results.children].entries())row.setAttribute('aria-selected',i===index);
    input.setAttribute('aria-activedescendant',results.children[index].id);
    results.children[index].scrollIntoView({block:'nearest'});
  }
  function run(button){
    dialog.close();
    if(button.isConnected&&!button.disabled&&!occupied())button.click();
  }
  function search(){
    const filter=input.value.trim().toLowerCase();
    results.replaceChildren();
    input.removeAttribute('aria-activedescendant');
    matches=controls().filter(b=>!b.disabled&&[b.title,b.dataset.command,b.id].join(' ').toLowerCase().includes(filter));
    get('noCommands').hidden=matches.length!==0;
    matches.forEach((b,i)=>{
      const row=document.createElement('div');
      row.id='result-'+i;row.role='option';
      const label=b.dataset.command||b.title;
      row.append(b.querySelector('svg')?.cloneNode(true)??document.createTextNode(''),label);
      if(b.dataset.key){
        const hint=document.createElement('kbd');hint.textContent=b.dataset.key;row.append(hint);
      }
      row.onclick=()=>run(b);
      row.onpointermove=()=>{if(i!==index)highlight(i);};
      results.append(row);
    });
    highlight(0);
  }
  function open(){
    if(occupied()||document.querySelector('dialog[open]'))return;
    dialog.showModal();input.value='';search();input.focus();
  }
  get('launcher').onclick=open;
  input.oninput=search;
  input.onkeydown=e=>{
    if(imeKey(e)||e.defaultPrevented)return;
    if(e.key==='ArrowDown'||e.key==='ArrowUp'){
      e.preventDefault();highlight(index+(e.key==='ArrowDown'?1:-1));
    }else if(submitKey(e)&&matches.length){
      e.preventDefault();run(matches[index]);
    }
  };
  window.addEventListener('keydown',e=>{
    if(!imeKey(e)&&(e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='k'&&!e.altKey){
      e.preventDefault();
      if(dialog.open)dialog.close();
      else if(!e.repeat&&!occupied()&&!document.querySelector('dialog[open]')){e.composedPath()[0].blur?.();open();}
    }
  },true);
}
