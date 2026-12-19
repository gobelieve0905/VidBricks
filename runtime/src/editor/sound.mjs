import {ui} from '../../../src/language.mjs';
import {assetUrl} from '../scene.mjs';
import {presets,score,readScore,synth,stems} from '../sound.mjs';
import {modal,button,field,input,dropdown,el} from './forms.mjs';

export async function soundEditor(ctx,item){
  ctx.pause();
  let initial;
  {
    const response=await fetch(assetUrl(item.path));
    if(!response.ok||Number(response.headers.get('content-length'))>6400000)throw Error('无法读取本地合成音频');
    initial=readScore(new Uint8Array(await response.arrayBuffer()));
  }
  const box=modal('soundEditor',ui('编辑合成参数','Edit synthesis'),'music');
  const names=['金币','跳跃','冲击','呼啸','升级','街机配乐','梦境配乐'];
  const choices=presets.map((p,i)=>[p,ui(names[i],p)]);
  choices.unshift(['original',item.name]);
  const preset=dropdown(choices,choices[0][0]),audio=el('audio'),buttons=el('div','resourceTools');
  audio.controls=true;
  const form=el('div','soundParams'),detail=el('details'),json=el('textarea');
  json.rows=9;json.style.width='100%';
  detail.append(el('summary','',ui('编辑声部与音符','Edit tracks and notes')),json);
  box.main.append(field('style',ui('声音','Sound'),preset),form,detail,audio,buttons);
  let recipe,controls,url;
  function reset(){
    recipe=preset.value==='original'?initial:score(preset.value);
    controls={};form.replaceChildren();
    function add(key,label,value,min,max,step=1){
      const n=input(value,'number',min,max,step);
      controls[key]=n;form.append(field(key,label,n));
    }
    if(recipe.kind==='music')add('bpm','BPM',recipe.bpm??120,40,240);
    add('seconds',ui('时长（秒，留空自动）','Seconds (blank for auto)'),recipe.seconds??'',.01,60,.01);
    add('transpose',ui('移调（半音）','Semitones'),recipe.transpose??0,-24,24);
    add('gain',ui('增益','Gain'),recipe.gain??1,0,2,.05);
    json.value=JSON.stringify(recipe.tracks).replaceAll('],[','],\n[');
    audio.pause();audio.removeAttribute('src');audio.load();
  }
  reset();preset.onchange=reset;
  function composition(){
    const data={...recipe,tracks:JSON.parse(json.value)};
    for(const [key,n] of Object.entries(controls))data[key]=n.value===''?undefined:n.valueAsNumber;
    return data;
  }
  function render(){
    const data=composition();
    const file=new File([synth(data)],'VB-'+(preset.value==='original'?recipe.kind:preset.value)+'.wav',{type:'audio/wav'});
    if(url)URL.revokeObjectURL(url);
    audio.src=url=URL.createObjectURL(file);
    box.warn('');
    return file;
  }
  buttons.append(button(ui('试听','Listen'),box.safe(()=>{render();return audio.play();})),
    button(ui('导出混音 WAV','Export mixed WAV'),box.safe(()=>{
      const link=el('a');link.download=render().name;link.href=url;link.click();
    })));
  box.footer.append(button(ui('分轨保存到素材库','Save tracks to library'),box.safe(async()=>{
    if(ctx.occupied())throw Error('编辑器忙，请稍后再试');
    const voices=stems(composition());
    const {failed}=await ctx.upload(voices.map((part,i)=>new File([synth(part)],
      'VB-'+(preset.value==='original'?recipe.kind:preset.value)+(voices.length>1?'-'+(i+1):'')+'.wav',{type:'audio/wav'})));
    if(failed.length)throw Error(failed.join(' / '));
    box.dialog.close();
  }),'primary'));
  box.dialog.onclose=()=>{audio.pause();if(url)URL.revokeObjectURL(url);};
  box.show();
}
