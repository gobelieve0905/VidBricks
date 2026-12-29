import {ui} from '../../../src/language.mjs';
import {imeKey,onEnter} from '../../../src/keyboard.mjs';
import {editLayers,interpolateCurve,sourceTime,sourceToFrame} from '../../../src/layers.mjs';
import {handles,keySelection,offsetKeys,retime} from './keyframes.mjs';
import {icon} from './icons.mjs';

const clamp=n=>Math.min(1,Math.max(0,n));
const round=n=>Math.round(clamp(n)*1000)/1000;
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
function path(ease){
  if(ease==='hold')return 'M0 100H100V0';
  const [x,y,u,v]=handles(ease);
  return 'M0 100C'+[x*100,100-y*100,u*100,100-v*100,100,0].join(' ');
}

export function curvePanel({root,scene,read,commit,preview,seek,pause,play,occupied,open}){
  const selection=keySelection();
  let row,visible=[],picked,segments=[],ease,drag,clipboard,signature;
  const presets=[
    ['linear',ui('线性','Linear')],['in',ui('缓入','Ease in')],['out',ui('缓出','Ease out')],['smooth',ui('缓入缓出','Smooth')],
    [[.16,1,.3,1],ui('快出','Swift')],[[.7,0,.84,0],ui('慢入','Slow in')],[[.85,0,.15,1],ui('强缓动','Strong')],['hold',ui('保持','Hold')]
  ];
  const tool=(id,glyph,name)=>`<button id="${id}" title="${name}" aria-label="${name}">${icon(glyph,15)}</button>`;
  root.innerHTML=`
    <div class="curveRow"><strong id="keyCount"></strong>
      <button id="allKeys">${ui('全选','All')}</button>
      <button id="clearKeys">${ui('清空选择','Deselect')}</button>
      ${tool('deleteKeys','trash',ui('删除选中关键帧','Delete selected keys'))}
    </div>
    <div id="keyList"></div>
    <p id="keyTip"></p>
    <div id="segment">
      <div class="curveRow">
        <strong id="interval"></strong>
        <button id="returnTimeline">${ui('返回轨道','Back to tracks')}</button>
        ${tool('playSegment','play',ui('预览当前区间','Preview segment'))}
        ${tool('copyEase','copy',ui('复制曲线','Copy curve'))}
        ${tool('pasteEase','paste',ui('粘贴曲线','Paste curve'))}
      </div>
      <div class="curveBox">
        <div id="graph">
          <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
            <path class="diagonal" d="M0 100L100 0"/>
            <path id="speedTrace" stroke="#77e5d7" stroke-dasharray="4 3"/>
            <path id="tangents"/><path id="spline"/>
          </svg>
          <i class="origin"></i><i class="destination"></i>
          <i id="curveTime"></i><i id="curveCursor"></i>
          <button class="point" data-index="0" aria-label="${ui('起点控制柄','Start handle')}"></button>
          <button class="point" data-index="2" aria-label="${ui('终点控制柄','End handle')}"></button>
        </div>
      </div>
      <div class="curveRow curveCaption"><button id="speedToggle" aria-pressed="false">${ui('速度','Speed')}</button><span id="curveName"></span><span id="progress"></span></div>
      <div id="coordinates">${['X1','Y1','X2','Y2'].map(name=>`<label>${name}<input aria-label="${name}" type="number" min="0" max="1" step="0.001"></label>`).join('')}</div>
      <div id="presets">${presets.map(([value,name])=>`<button title="${name}"><svg viewBox="-4 -5 108 110" aria-hidden="true"><path d="${path(value)}"/></svg>${name}</button>`).join('')}</div>
    </div>
    <div id="batch">
      <div class="curveRow"><strong>${ui('批量调整','Batch edit')}</strong><button id="distribute">${ui('等距分布','Even spacing')}</button></div>
      <form id="offsets">
        <select aria-label="${ui('调整属性','Property')}" id="property">
          <option value="time">${ui('时间 · 帧','Time · f')}</option>
          <option value="x">X · px</option><option value="y">Y · px</option>
          <option value="scale">${ui('缩放 · %','Scale · %')}</option><option value="scaleX">${ui('宽度 · %','Width · %')}</option><option value="scaleY">${ui('高度 · %','Height · %')}</option>
          <option value="opacity">${ui('透明度 · %','Opacity · %')}</option>
        </select>
        <input id="amount" type="number" step="1" required value="1" aria-label="${ui('增减量','Delta')}">
        <button id="adjust">${ui('应用','Apply')}</button>
      </form>
    </div>
    <p id="curveStatus" role="status"></p>`;
  const get=id=>root.querySelector('#'+id);
  const points=[...root.querySelectorAll('.point')],fields=[...get('coordinates').children].map(label=>label.querySelector('input'));
  const buttons=[...get('presets').children];
  const at=k=>sourceToFrame(row,k.f);
  get('returnTimeline').onclick=()=>root.getRootNode().getElementById('curveDock').click();
  const status=message=>get('curveStatus').textContent=message;
  const canEdit=()=>row&&!row.disabled&&!occupied();
  const data=keys=>editLayers(scene,read().draft,{[row.id]:{keys}});
  const blocked=()=>status(ui('调整超出范围或与其他关键帧冲突，未修改。','Outside the allowed range or keys would overlap. Nothing changed.'));
  function change(keys,move=false){
    if(!canEdit())return;
    if(!keys)return blocked();
    status('');
    if(same(keys,row.keys))return;
    const index=row.keys.findIndex(k=>picked.has(k.f));
    if(move)selection.remap(row,keys);
    commit(data(keys));
    if(move&&index>=0)seek(at(keys[index]));
  }
  function batch(prop,amount){
    if(!picked.size)return;
    if(prop==='time'||prop==='distribute')change(retime(row,picked,amount,prop==='distribute'),true);
    else change(offsetKeys(row.keys,picked,prop,amount));
  }
  function remove(){
    if(!picked.size||!canEdit())return;
    change(row.keys.filter(k=>!picked.has(k.f)));
  }
  const eased=value=>row.keys.map(k=>segments.includes(k)?{...k,ease:value}:k);
  function applyEase(value){
    if(!segments.length||!canEdit())return;
    change(eased(value));
  }
  function cursor(frame,value){
    if(!segments.length)return;
    const first=segments[0],last=row.keys[row.keys.indexOf(first)+1];
    const t=clamp((sourceTime(row,frame)-first.f)/(last.f-first.f));
    const y=t===1?1:interpolateCurve(t,value);
    get('curveTime').style.left=t*100+'%';
    get('curveCursor').style.left=t*100+'%';
    get('curveCursor').style.bottom=y*100+'%';
    get('progress').textContent=ui('进度 ','Progress ')+Math.round(y*100)+'%';
  }
  const speed=get('speedToggle');
  speed.onclick=()=>{
    speed.ariaPressed=String(speed.ariaPressed!=='true');
    plotSpeed(ease);
  };
  function plotSpeed(value){
    const trace=get('speedTrace');
    trace.setAttribute('d','');
    speed.disabled=value==='hold';
    if(speed.disabled||speed.ariaPressed!=='true')return;
    // Average progress per time slice, normalised to this segment's peak.
    const samples=Array.from({length:101},(_,i)=>i===0?0:i===100?1:interpolateCurve(i/100,value));
    const rates=samples.slice(1).map((v,i)=>100*(v-samples[i]));
    const peak=Math.max(1,...rates);
    trace.setAttribute('d',rates.map((v,i)=>(i?'L':'M')+(i+.5)+' '+(100-96*v/peak)).join(' '));
    speed.title=ui('虚线为相对速度，峰值约为平均速度的 ','Dashed line · peak / average ≈ ')+peak.toFixed(2)+'×';
  }
  function draw(value,mixed=false){
    plotSpeed(value);
    const [x,y,u,v]=handles(value);
    get('spline').setAttribute('d',path(value));
    get('tangents').setAttribute('d',value==='hold'?'':`M0 100L${x*100} ${100-y*100}M100 0L${u*100} ${100-v*100}`);
    points.forEach((point,i)=>{
      point.hidden=value==='hold';
      point.style.left=(i?u:x)*100+'%';
      point.style.bottom=(i?v:y)*100+'%';
    });
    fields.forEach((input,i)=>{
      input.disabled=value==='hold';
      input.value=input.disabled?'':round([x,y,u,v][i]);
    });
    const preset=presets.findIndex(([item])=>same(item,value));
    buttons.forEach((button,i)=>button.setAttribute('aria-pressed',!mixed&&i===preset));
    get('curveName').textContent=mixed?ui('混合 · 显示首段','Mixed · first segment'):presets[preset]?.[1]??ui('自定义贝塞尔','Custom Bézier');
    cursor(read().frame,value);
  }
  function mark(){
    const tree=document.querySelector('#agent-layers').shadowRoot;
    for(const dot of tree.querySelectorAll('.tick')){
      const on=dot.closest('.row').dataset.id===row?.id&&picked.has(Number(dot.dataset.source));
      dot.setAttribute('aria-pressed',on);
    }
  }
  function update(node,frame,force=false){
    if(drag)return;
    const changed=row!==node;
    row=node;
    if(changed||force){
      visible=selection.sync(row);picked=selection.selected(row);
      mark();
      if(changed)status('');
    }
    if(!row||row.disabled)return;
    const index=visible.findLastIndex(k=>k.f<=sourceTime(row,frame));
    const nextSignature=[...picked].join(',')+'|'+(picked.size?'':index);
    if(!changed&&!force&&signature===nextSignature){cursor(frame,ease);return;}
    signature=nextSignature;
    const choices=visible.slice(0,-1);
    const segment=Math.max(0,Math.min(index,choices.length-1));
    segments=picked.size?choices.filter(k=>picked.has(k.f)):choices.slice(segment,segment+1);
    const count=picked.size;
    if(force)status('');
    get('keyCount').textContent=ui('已选 ','Selected ')+count+' / '+visible.length;
    get('allKeys').disabled=!visible.length;
    get('clearKeys').disabled=get('deleteKeys').disabled=!count;
    get('distribute').disabled=count<3;
    get('adjust').disabled=!count;
    get('batch').hidden=!visible.length;
    for(const item of get('property').options)item.disabled=row.audio&&!['time','opacity'].includes(item.value);
    if(get('property').selectedOptions[0].disabled)get('property').value='time';
    get('property').lastElementChild.textContent=row.audio?ui('音量 · %','Volume · %'):ui('透明度 · %','Opacity · %');
    const list=get('keyList');
    if(changed||force){
      const left=list.scrollLeft;
      list.replaceChildren(...visible.map((k,index)=>{
        const button=document.createElement('button');
        button.textContent=at(k);button.setAttribute('aria-pressed',picked.has(k.f));
        button.onclick=e=>{
          if(!canEdit())return;
          pause();selection.choose(row,k.f,e);update(row,read().frame,true);
          list.children[index]?.focus({preventScroll:true});
          seek(at(k));
        };
        return button;
      }));
      list.scrollLeft=left;
    }
    get('segment').hidden=!segments.length;
    get('keyTip').textContent=visible.length<2?ui('用 K 在两个不同时间点添加关键帧，即可编辑曲线。','Press K at two different frames to edit a curve.'):
      !segments.length?ui('末帧没有出段。选择前一个关键帧编辑入段。','The last key has no outgoing curve. Select the preceding key.'):
      count>1?ui('将调整 '+segments.length+' 个出段，末帧除外。',segments.length+' outgoing segments. The last key has no outgoing curve.'):
      ui('Shift 连选，⌘ / Ctrl 加选。曲线作用于出段。','Shift selects a range. Ctrl / ⌘ toggles keys. Curves affect outgoing segments.');
    if(!segments.length)return;
    const first=segments[0],last=row.keys[row.keys.indexOf(first)+1];
    get('interval').textContent=(segments.length>1?ui('首段 ','First '):'')+at(first)+' → '+at(last)+ui(' 帧',' f');
    get('pasteEase').disabled=!clipboard;
    ease=first.ease;
    draw(ease,segments.some(k=>!same(k.ease,ease)));
  }
  function all(){if(canEdit()){selection.all(row);update(row,read().frame,true);}}
  function clear(){selection.clear();update(row,read().frame,true);}
  get('allKeys').onclick=all;
  get('clearKeys').onclick=clear;
  get('deleteKeys').onclick=remove;
  get('distribute').onclick=()=>batch('distribute',0);
  get('offsets').onsubmit=e=>{e.preventDefault();batch(get('property').value,get('amount').valueAsNumber);};
  get('copyEase').onclick=()=>{
    clipboard=ease;get('pasteEase').disabled=false;
    status(ui('已复制当前曲线，可粘贴到其他区间。','Curve copied. Paste it onto another segment.'));
  };
  get('pasteEase').onclick=()=>{if(clipboard)applyEase(clipboard);};
  const graph=get('graph');
  graph.title=ui('横轴为时间，纵轴为进度。拖动网格定位，拖动控制柄修改曲线。','Time runs left to right, progress bottom to top. Drag the grid to seek or a handle to edit.');
  function scrub(e){
    const first=segments[0],last=row.keys[row.keys.indexOf(first)+1];
    const box=graph.getBoundingClientRect();
    const t=clamp((e.clientX-box.left)/box.width);
    seek(sourceToFrame(row,Math.round(first.f+(last.f-first.f)*t)));
  }
  graph.onpointerdown=e=>{
    if(e.target.closest('.point')||!canEdit()||!segments.length||e.button||!e.isPrimary)return;
    e.preventDefault();pause();
    if(!picked.size){selection.choose(row,segments[0].f);update(row,read().frame,true);}
    graph.setPointerCapture(e.pointerId);scrub(e);
  };
  graph.onpointermove=e=>{if(graph.hasPointerCapture(e.pointerId)&&segments.length)scrub(e);};
  get('playSegment').onclick=()=>{
    if(!canEdit()||!segments.length)return;
    const first=segments[0],last=row.keys[row.keys.indexOf(first)+1];
    if(!picked.size){selection.choose(row,first.f);update(row,read().frame,true);}
    pause();play({from:at(first),to:at(last)});
  };
  buttons.forEach((button,i)=>button.onclick=()=>applyEase(presets[i][0]));
  fields.forEach((field,i)=>{
    onEnter(field,()=>field.blur());
    field.onchange=()=>{
      if(!Number.isFinite(field.valueAsNumber)||field.valueAsNumber<0||field.valueAsNumber>1){
        draw(ease);
        status(ui('曲线控制点的数值应在 0 到 1 之间。已保留原曲线。','Use a value from 0 to 1. The curve was not changed.'));
        return;
      }
      const next=[...handles(ease)];next[i]=round(field.valueAsNumber);
      field.value=next[i];applyEase(next);
    };
  });
  function end(cancel){
    if(!drag)return;
    const {next,handle,id}=drag;
    drag=null;
    if(handle.hasPointerCapture(id))handle.releasePointerCapture(id);
    if(cancel||!next||same(next,ease)){update(row,read().frame,true);preview(read().draft);}
    else applyEase(next);
  }
  for(const point of points){
    const index=Number(point.dataset.index);
    point.onpointerdown=e=>{
      if(!canEdit()||e.button||!e.isPrimary)return;
      pause();e.preventDefault();
      point.setPointerCapture(e.pointerId);
      drag={id:e.pointerId,handle:point,box:get('graph').getBoundingClientRect()};
    };
    point.onpointermove=e=>{
      if(drag?.id!==e.pointerId)return;
      const {box}=drag;
      const next=[...handles(ease)];
      next[index]=round((e.clientX-box.left)/box.width);
      next[index+1]=round((box.bottom-e.clientY)/box.height);
      drag.next=next;draw(next);preview(data(eased(next)));
    };
    point.onpointerup=e=>{if(drag?.id===e.pointerId)end(false);};
    point.onpointercancel=point.onlostpointercapture=()=>end(true);
    point.onkeydown=e=>{
      const direction={ArrowLeft:-1,ArrowRight:1,ArrowUp:1,ArrowDown:-1}[e.key];
      if(!direction)return;
      e.preventDefault();
      const next=[...handles(ease)],i=index+Number(['ArrowUp','ArrowDown'].includes(e.key));
      next[i]=round(next[i]+direction*(e.shiftKey ? .1 : .01));
      applyEase(next);
    };
  }
  window.addEventListener('blur',()=>end(true));
  window.addEventListener('keydown',e=>{
    if(drag&&e.key==='Escape'&&!imeKey(e)){e.preventDefault();e.stopImmediatePropagation();end(true);}
  },true);
  function editKey(node,key,prop,value){
    if(!canEdit()||row.id!==node.id||!Number.isFinite(value))return;
    const current=row.keys.find(k=>k.f===key.f);
    if(!current||current[prop]!==key[prop])return blocked();
    change(offsetKeys(row.keys,new Set([key.f]),prop,value-current[prop]));
  }
  return {selection,update,open,all,clear,remove,editKey,dragging:()=>!!drag};
}
