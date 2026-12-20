import {ui} from '../../../src/language.mjs';
import {button,el,field,input} from './forms.mjs';
import {aiService} from './assistant-service.mjs';

export function frameRateField(id){
  const control=input('','number',1,120,0.001);
  control.id=id;
  control.title=ui('1–120 fps，最多三位小数。留空沿用原始帧率。','1–120 fps, up to three decimals. Leave blank for original rate.');
  control.placeholder=ui('原始帧率','Original');
  const list=el('datalist');
  list.id=id+'Rates';
  for(const fps of [23.976,24,25,29.97,30,50,59.94,60,120])list.append(new Option('',String(fps)));
  control.setAttribute('list',list.id);
  const label=field(id,ui('导出帧率 (fps)','Output fps'),control);
  label.append(list);
  return {label,control,value:()=>control.value?control.valueAsNumber:undefined};
}

// Named checkpoints use the current draft, including its active creative version.
// Export always refers to immutable IDs, even after a rename or another save.
export function historyPicker(read,render,warn){
  const api=aiService(read);
  const box=el('section','exportHistory'),list=el('div','exportPoints');
  const name=input();
  name.id='exportName';name.maxLength=120;
  name.placeholder=ui('给当前稿命名','Name the current draft');
  name.ariaLabel=name.placeholder;
  const selected=()=>[...list.querySelectorAll('input:checked')].map(n=>n.value);
  let sequence=0,busy=false;
  function update(){
    const count=selected().length;
    render.disabled=busy||!count;
    render.textContent=ui('导出所选版本','Export selected')+' ('+count+')';
    save.disabled=busy||!name.value.trim();
  }
  function row(item){
    const check=input(false,'checkbox'),label=el('label');
    check.value=item.id;
    check.disabled=item.status!=='complete';
    const title=el('span','',(item.pinned?'★ ':'')+item.name);
    title.title=item.name;
    label.append(check,title,el('small','',check.disabled?ui('缺少依赖','Incomplete'):new Date(item.date).toLocaleString(document.documentElement.lang)));
    return label;
  }
  async function load(create=false){
    const ticket=++sequence;
    busy=true;name.disabled=true;update();warn('');
    try{
      let point;
      if(create){
        const {master,choice,manual,composition:id}=read();
        ({point}=await api({action:'checkpoint',id,doc:master,manual,choice,name:name.value.trim()}));
        if(ticket!==sequence)return;
        name.value='';
      }
      const {items}=await api({action:'versions'});
      if(ticket!==sequence)return;
      const keep=new Set(selected());
      if(point)keep.add(point.id);
      const other=el('details');
      other.append(el('summary','',ui('其他保存记录','Other saves')));
      list.replaceChildren();
      for(const item of items){
        if(item.source==='legacy')continue;
        const label=row(item),check=label.firstChild;
        check.checked=!check.disabled&&keep.has(item.id);
        if(item.source==='named'||item.pinned)list.append(label);
        else other.append(label);
      }
      if(!list.children.length)list.append(el('small','',ui('先将当前稿存为命名版本，修改后可再存一版。','Save a named version, then edit and save another.')));
      if(other.children.length>1){other.open=!!other.querySelector('input:checked');list.append(other);}
      if(point?.status==='incomplete')warn(ui('版本已保存，缺少依赖，暂时不能导出。','Version saved with missing dependencies.'));
    }catch(error){if(ticket===sequence)warn(error.message);}
    finally{if(ticket===sequence){busy=false;name.disabled=false;update();}}
  }
  const save=button(ui('保存版本','Save version'),()=>load(true));
  save.id='saveExportVersion';
  name.oninput=update;
  name.onkeydown=e=>{if(!e.isComposing&&e.key==='Enter')save.click();};
  list.onchange=update;
  const line=el('div','cluster');
  line.append(name,save);
  box.append(line,list);
  box.hidden=true;
  return {box,selected,open(){box.hidden=false;list.replaceChildren();void load();},
    close(){sequence++;box.hidden=true;}};
}
