import {ui} from '../../../src/language.mjs';
import {isMaster} from '../editions.mjs';
import {planTracks} from '../linked-tracks.mjs';
import {modal,field,el,input,dropdown,button} from './forms.mjs';

export const trackLabel=()=>ui('轨道关联与烘焙…','Track links and baking…');
export function trackDialog({read,change,pause,occupied,scene},selection){
  pause();
  const start=read(),ids=[...selection];
  const {dialog,main,footer,warn,show,safe}=modal('trackPlan',trackLabel());
  const options=[
    ['object',ui('烘焙当前对象','Bake object')],
    ['property',ui('烘焙单个属性','Bake property')],
    ['selection',ui('烘焙选区及子层','Bake selection and children')],
    ['shot',ui('烘焙当前镜头','Bake current shot')]
  ];
  if(scene.trackIds?.length)options.push(['speed',ui('调整关联轨道速度','Retime linked tracks')],['detach',ui('解除选中对象的逻辑关联','Detach selected tracks')]);
  const mode=dropdown(options,ids.length>1?'selection':'object');
  const property=dropdown(['x','y',['scale',ui('缩放','Scale')],['scaleX',ui('水平缩放','Scale X')],['scaleY',ui('垂直缩放','Scale Y')],['opacity',ui('透明度','Opacity')]]);
  const speed=input(scene.trackState?.speed??1,'number',0.1,10,0.05);
  const tolerance=input(0.1,'number',0,2,0.01);
  const tools=el('div','twoFields'),preview=el('div','trackPreview');
  preview.setAttribute('aria-live','polite');
  const choices=field('mode',ui('操作','Action'),mode);
  const prop=field('property',ui('覆盖属性','Override'),property);
  const rate=field('speed',ui('相对原始速度 ×','Original speed ×'),speed);
  const precision=field('tolerance',ui('最大误差（像素或百分点）','Max error (px or percentage points)'),tolerance);
  main.append(tools,preview);
  let plan;
  function fresh(){
    const current=read();
    if(!isMaster(current.choice))throw Error(ui('请在母版中编辑轨道','Edit tracks in the master'));
    if(occupied()||current.conflict||start.generation!==current.generation||start.revision!==current.revision||start.version!==current.version||
      start.composition!==current.composition||start.frame!==current.frame)
      throw Error(ui('草稿或当前帧已变化，请关闭后重新预览','Draft or frame changed. Reopen the preview.'));
  }
  const apply=button(ui('应用到草稿','Apply to draft'),safe(()=>{
    fresh();
    if(!plan)throw Error(ui('请重新预览','Refresh the preview'));
    change(plan.next);
    dialog.close();
  }),'primary');
  footer.append(button(ui('取消','Cancel'),()=>dialog.close()),apply);
  const refresh=safe(()=>{
    plan=null;apply.disabled=true;warn('');preview.replaceChildren();
    fresh();
    const action=mode.value;
    const result=planTracks(start.current,scene.id,{action,ids,field:property.value,frame:start.frame,
      tolerance:['property','detach'].includes(action)?0:tolerance.valueAsNumber,speed:speed.valueAsNumber});
    const {affected,report}=result;
    const next=result.next.manifest.compositions.find(s=>s.id===scene.id);
    const independent=new Set(next.trackState.detached);
    const detached=affected.filter(k=>independent.has(k));
    preview.append(el('strong','',ui('影响对象','Affected layers')+' · '+affected.length),
      el('div','trackIds',affected.join('、')));
    if(action==='property')preview.append(el('small','',ui('仅固定所选属性，其他属性继续随逻辑更新。','Only the selected channel is pinned.')));
    if(detached.length)preview.append(el('small','',ui('独立轨道，不再跟随重新生成或调速','Independent of regeneration and retiming')+' · '+detached.length));
    if(report.length){
      const total=k=>report.reduce((sum,r)=>sum+r[k],0);
      preview.append(el('div','',ui('本地轨迹逐帧采样','Local samples')+' '+total('samples')+' → '+total('keys')+
        ui(' 个关键帧，最大误差 ',' keys, maximum error ')+Math.max(...report.map(r=>r.maxError)).toFixed(4)));
      for(const line of new Set(report.flatMap(r=>r.boundaries)))preview.append(el('div','warning',line));
    }
    const types={hit:ui('命中','Hit'),contact:ui('接触','Contact'),arrival:ui('到达','Arrival'),end:ui('结束','End')};
    const events=next.timing?.events?.filter(e=>e.sources)??[];
    if(events.length)preview.append(el('strong','',ui('事件时间轴 · 帧','Event timeline · frames')));
    for(const e of events){
      const old=scene.timing.events.find(r=>r.id===e.id);
      const label=e.after?' · '+e.after+(e.offset>=0?'+':'')+e.offset:'';
      preview.append(el('div','trackEvent',types[e.type??'hit']+' · '+e.id+label+' · '+old.base+' → '+e.base+
        '  '+e.sources.join(', ')+' → '+[e.result,...e.targets].filter(Boolean).join(', ')));
    }
    plan=result;
    apply.disabled=action==='speed'&&speed.valueAsNumber===(scene.trackState?.speed??1);
  });
  mode.onchange=()=>{
    tools.replaceChildren(choices);
    if(mode.value!=='detach')tools.append(mode.value==='property'?prop:mode.value==='speed'?rate:precision);
    refresh();
  };
  property.onchange=refresh;
  tolerance.oninput=speed.oninput=refresh;
  mode.onchange();
  show();
}
