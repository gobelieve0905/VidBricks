import {maxSeconds} from '../creation-limits.mjs';
import {ui} from '../../../src/language.mjs';
import {button,el,field,input} from './forms.mjs';
import {briefSettings,missingVideoSpecs} from '../brief.mjs';

const describe=s=>s.width+' × '+s.height+' · '+s.seconds+' s · '+s.fps+' fps · '+s.count+ui(' 个镜头',' shots');

// Each chat owns its question. No global modal and no model request until answered.
export function videoQuestion({left,prompt,lifetime}){
  let pending;
  function ask(settings,current,missing={},brief='',manualCount=false){
    const incomplete=missing.size||missing.duration;
    const conflict=describe(settings)!==describe(current);
    if(!incomplete&&!conflict)return Promise.resolve(settings);
    if(pending)return Promise.resolve(null);
    const card=el('form','aiSettingsConflict');
    const title=incomplete?missing.size&&missing.duration?ui('视频尺寸和总时长是多少？','What size and duration should the video be?'):
      missing.size?ui('视频尺寸是多少？','What size should the video be?'):ui('视频总时长是多少？','How long should the video be?'):
      ui('会话要求和当前设置不同，请选择','Choose the video settings');
    const error=el('output','warning'),actions=el('div','buttonRow');
    const echo=el('div','aiPending',brief);
    card.setAttribute('aria-label',title);card.append(el('strong','',title));
    if(conflict)card.append(el('p','',(incomplete?ui('建议　','Suggested  '):ui('会话要求　','Request  '))+describe(settings)),
      el('p','',ui('当前设置　','Settings  ')+describe(current)));
    const width=input(settings.width,'number',128,4096,2),height=input(settings.height,'number',128,4096,2);
    const seconds=input(settings.seconds,'number',1/settings.fps,maxSeconds,'any');
    function choices(items,boxes){
      const row=el('div','aiPresets');
      const refresh=()=>[...row.children].forEach((b,i)=>b.ariaPressed=String(boxes.every((n,j)=>n.valueAsNumber===items[i][j+1])));
      for(const [label,...values] of items)row.append(button(label,()=>{
        boxes.forEach((n,i)=>n.value=values[i]);refresh();
      }));
      for(const n of boxes){n.required=true;n.oninput=refresh;}
      refresh();card.append(row);
    }
    if(missing.size){
      choices([['9:16',1080,1920],['16:9',1920,1080],['1:1',1080,1080]],[width,height]);
      const fields=el('div','twoFields');
      fields.append(field('askWidth',ui('宽度（像素）','Width (px)'),width),field('askHeight',ui('高度（像素）','Height (px)'),height));
      card.append(fields);
    }
    if(missing.duration){
      choices([15,30,60].map(n=>[n+ui(' 秒',' s'),n]),[seconds]);
      card.append(field('askSeconds',ui('总时长（秒）','Duration (s)'),seconds));
    }
    card.append(error,actions);
    const draft=prompt.value,placeholder=prompt.placeholder;
    if(brief)left.append(echo);
    left.append(card);
    prompt.value='';prompt.dispatchEvent(new Event('input'));
    prompt.placeholder=ui('也可以直接回复规格，如 1080×1920，30 秒','Or reply with 1080×1920, 30 seconds');
    return new Promise(resolve=>{
      function finish(value){
        pending=undefined;
        lifetime.removeEventListener('abort',cancel);
        echo.remove();card.remove();
        prompt.value=draft;prompt.placeholder=placeholder;
        prompt.dispatchEvent(new Event('input'));
        resolve(value);
      }
      const cancel=()=>finish(null);
      actions.append(button(ui('取消','Cancel'),cancel));
      if(conflict)actions.append(button(ui('使用当前设置','Use settings'),()=>finish(current)));
      const submit=button(incomplete?ui('确认并生成','Confirm and create'):ui('使用会话要求','Use request'),null,'primary');
      submit.type='submit';actions.append(submit);
      function answer(text){
        try{
          if(!text&&!card.reportValidity())return;
          if(!text&&!incomplete)return finish(settings);
          const base={...settings,width:width.valueAsNumber,height:height.valueAsNumber,seconds:seconds.valueAsNumber};
          const fixed=manualCount||/\d+\s*个?\s*(?:分镜|镜头|shots?\b)/i.test(brief);
          if(missing.duration&&!fixed)base.count=Math.min(48,Math.max(1,Math.floor(base.seconds)),Math.max(3,Math.ceil(base.seconds/5)));
          if(text){
            if(/^(使用|保留|沿用)?(当前设置|当前规格|原设置|use settings)$/i.test(text))return finish(current);
            if(/^(使用|按)?(会话要求|建议规格|确认|use request)$/i.test(text))text='';
            else{
              if(missing.duration&&!missing.size&&/^\d+$/.test(text))text+='s';
              const absent=missingVideoSpecs(text);
              if(absent.size&&absent.duration)throw Error(ui('请填写尺寸或时长，或在上方选择。','Enter size or duration, or choose above.'));
              const value=briefSettings(text,base,fixed);
              if(missing.size&&absent.size||missing.duration&&absent.duration){
                width.value=value.width;height.value=value.height;seconds.value=value.seconds;
                for(const n of card.querySelectorAll('input'))n.dispatchEvent(new Event('input'));
                error.textContent=ui('已填入答复，请确认其余规格。','Reply added. Confirm the other settings.');return;
              }
              return finish(value);
            }
          }
          finish(briefSettings('',base));
        }catch(err){error.textContent=err.message;}
      }
      card.onsubmit=e=>{e.preventDefault();answer('');};
      pending={draft,cancel,reply:()=>{if(prompt.value.trim())answer(prompt.value.trim());else submit.focus();}};
      lifetime.addEventListener('abort',cancel,{once:true});
      card.scrollIntoView({block:'nearest'});prompt.focus({preventScroll:true});
    });
  }
  return {ask,draft:()=>pending?.draft,active:()=>!!pending,reply:()=>pending?.reply(),cancel:()=>pending?.cancel()};
}
