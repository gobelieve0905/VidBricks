import {ui} from './language.mjs';
import {eventFrame, timingVersion, validateTiming} from './timing.mjs';
import {positionContractVersion, positionId, positionOffset} from './position.mjs';
import {contentValue, maxTextLength, setContentValue} from './content.mjs';
import {connectEditor} from './live-editor.mjs';
import {mountLayers} from './layer-panel.mjs';
import {setEventFrame} from './refine-operations.mjs';

import {scaleMin, scaleMax, scalePercent, transformMeta} from './transform.mjs';

const binding = '[data-remotion-agent-refine]';
const integer = (v,min,max) => Math.max(min, Math.min(max, Math.round(v)));

export function createRefinement({studio, request, panel, node, button, progress, selectedModel, aiReady, aiHint}) {
  let saved, revision, draft, busy = false;
  let catalog, proposal, previewing = false, instruction = '';
  const textBuffers = new Map();
  const editingLocked = () => busy || !!drag || previewing;
  let past = [], future = [];
  let eventId, drag, loop;
  let snapshot = '';
  let error = '';
  const equal = (a,b) => JSON.stringify(a) === JSON.stringify(b);
  const preview = () => {
    const element = studio.element?.();
    return element?.closest(binding) ?? document.querySelector(`.remotion-studio-composition-container ${binding}`);
  };
  function adapter() {
    try {
      const config = JSON.parse(preview()?.dataset.remotionAgentRefine ?? 'null');
      return config && (config.version === undefined || config.version === positionContractVersion || config.version === 2) ? config : null;
    }
    catch { return null; }
  }
  function readTiming(surface) {
    try {
      const value = JSON.parse(surface?.dataset.remotionAgentTiming ?? 'null');
      return value?.version === timingVersion ? validateTiming(value) : null;
    } catch { return null; }
  }
  function publish(values = draft) {
    window.__remotionAgentRefinement = values ?? null;
    window.dispatchEvent(new Event('remotion-agent:refine'));
  }
  function setDraft(next, previous = draft) {
    if (equal(next, previous)) return;
    past.push(previous);
    if (past.length > 60) past.shift();
    future = [];
    draft = next;
    publish();
    paint();
  }
  function step(from, to) {
    if (editingLocked() || !from.length) return false;
    to.push(draft);
    draft = from.pop();
    publish();
    layers.refresh(true);
    paint(true);
    return true;
  }
  const undo = () => step(past, future);
  const redo = () => step(future, past);
  async function work(fn) {
    if (busy || drag) return;
    busy = true;
    error = '';
    paint(true);
    try { await fn(); }
    catch (err) { error = err.message; }
    finally { busy = false; paint(true); }
  }
  async function load() {
    const data = await request('/refine/read');
    textBuffers.clear();
    catalog = data?.catalog;
    proposal = undefined;
    previewing = false;
    revision = data?.revision;
    saved = data?.values;
    draft = saved;
    past = [];
    future = [];
    publish(null);
  }
  function saveDraft(){
    if(editingLocked()||!draft||equal(saved,draft))return;
    return work(async()=>{
      const data=await request('/refine/save',{revision,values:draft});
      saved=draft=data.values; revision=data.revision; proposal=undefined;
      past=[];future=[];publish();
    });
  }
  const layers=mountLayers({studio,commit:setDraft,save:saveDraft,undo,redo,locked:editingLocked,reload:()=>{if(!editingLocked())void work(load)},
    read:()=>({draft,catalog,error,busy,dirty:!!draft&&!equal(saved,draft)})});
  connectEditor(request,()=>{
    const composition=location.pathname.slice(1),ctx=layers.context();
    const focused=document.activeElement?.shadowRoot?.activeElement;
    return {...ctx,composition,base:revision,values:catalog?.some(s=>s.id===composition&&s.layerVersion===1)?draft:null,
      dirty:!!draft&&!equal(draft,saved),locked:editingLocked()||ctx.dragging||!!focused?.matches('input:focus,textarea:focus,select:focus')};
  },next=>{setDraft(next);layers.refresh(true);paint(true)});
  async function toggleLoop(event, frame, duration) {
    if (loop) { const stop = loop; loop = undefined; clearTimeout(stop.timer); await studio.pause(); return; }
    if (!await studio.playback()) throw Error(ui('Studio 播放控制尚未就绪', 'Studio playback controls are not ready'));
    const [start,last] = event.range ?? [Math.max(0, frame-8), Math.min(duration-1,frame+8)];
    const range = {start, end:last+1, timer:null, route:location.pathname};
    await studio.pause();
    await studio.seek(range.start);
    await studio.play();
    loop = range;
    async function tick() {
      try {
        const playback = await studio.playback();
        if (loop !== range) return;
        if (playback?.playing !== true || location.pathname !== range.route) { loop = undefined; paint(true); return; }
        if (playback.currentFrame >= range.end || playback.currentFrame < range.start) await studio.seek(range.start);
        if (loop === range) range.timer = setTimeout(tick, 90);
      } catch { if (loop === range) { loop = undefined; paint(true); } }
    }
    range.timer = setTimeout(tick, 90);
  }
  function changePosition(key, xy, base = draft) {
    const positions = {...base.positions};
    if (xy.some(Boolean)) positions[key] = xy;
    else delete positions[key];
    return {...base, positions};
  }
  function changeScale(key, value, base = draft) {
    const scales = {...base.scales};
    if (value === 100) delete scales[key];
    else scales[key] = value;
    const {scales: before, ...rest} = base;
    return Object.keys(scales).length || saved?.scales ? {...rest, scales} : rest;
  }
  function field(name, value, min, max, update) {
    const label = node('label', name, 'refine-field');
    const input = node('input');
    input.type = 'number'; input.step = '1'; input.value = value;
    input.min = min; input.max = max; input.disabled = editingLocked();
    input.onchange = () => {
      if (editingLocked() || !input.value || !Number.isFinite(input.valueAsNumber)) return;
      const next = integer(input.valueAsNumber,min,max);
      input.value = next;
      update(next);
    };
    input.onblur = () => { queueMicrotask(() => paint()); };
    input.onkeydown = event => { if (event.key === 'Enter') { event.preventDefault(); input.blur(); } };
    label.append(input);
    return label;
  }
  function renderContent(object) {
    const fields = object.content;
    const section = node('section', '', 'refine-section refine-content');
    section.append(node('strong', ui('文案、颜色与素材', 'Text, colors and assets')));
    for (const [field, title] of [['text', ui('文案', 'Text')], ['color', ui('颜色', 'Color')], ['asset', ui('替换素材', 'Replace asset')]]) {
      if (!Object.hasOwn(fields, field)) continue;
      const label = node('label', title, 'refine-field');
      const control = node(field === 'text' ? 'textarea' : field === 'asset' ? 'select' : 'input');
      if (field === 'text') control.maxLength = maxTextLength;
      if (field === 'color') control.type = 'color';
      if (field === 'asset') for (const item of fields.asset.options) control.add(new Option(item.name, item.path));
      control.value = contentValue(previewing ? proposal.values : draft, object, field);
      control.disabled = editingLocked();
      if (field === 'text' && !previewing) {
        control.value = textBuffers.get(object.id) ?? control.value;
        control.oninput = () => textBuffers.set(object.id, control.value);
      }
      const apply = () => {
        if (editingLocked()) return;
        if (field === 'text') textBuffers.delete(object.id);
        setDraft(setContentValue(draft, object, field, control.value));
        paint(true);
      };
      label.append(control);
      const row = node('div', '', 'refine-content-field');
      row.append(label);
      if (field === 'text') {
        const preview = button(ui('预览文案', 'Preview text'), apply, 'quiet');
        preview.disabled = editingLocked();
        row.append(preview);
      }
      else control.onchange = apply;
      if (field === 'asset' && fields.asset.options.length > 1) {
        const next = button(ui('下一份素材', 'Next asset'), () => {
          if (editingLocked()) return;
          control.selectedIndex = (control.selectedIndex + 1) % control.options.length;
          apply();
        }, 'quiet');
        next.disabled = editingLocked();
        row.append(next);
      }
      if (field === 'color') {
        const hex = node('input');
        hex.type = 'text'; hex.maxLength = 7; hex.value = control.value;
        hex.setAttribute('aria-label',ui('十六进制色值', 'Hex color'));
        hex.disabled = editingLocked();
        hex.onchange = () => {
          if (!/^#[0-9a-f]{6}$/i.test(hex.value)) { hex.value = control.value; return; }
          control.value = hex.value;
          apply();
        };
        row.append(hex);
      }
      if (Object.hasOwn(draft.content?.[object.id] ?? {}, field)) {
        const reset = button(ui('恢复默认', 'Reset'), () => {
          if (editingLocked()) return;
          if (field === 'text') textBuffers.delete(object.id);
          setDraft(setContentValue(draft, object, field, null));
        }, 'quiet');
        reset.disabled = editingLocked();
        reset.setAttribute('aria-label', ui(`恢复${title}默认值`, `Reset ${title}`));
        row.append(reset);
      }
      section.append(row);
    }
    return section;
  }
  // Model detection can finish mid-composition. Keep the active textarea and its selection intact.
  function updateAI(section = panel.querySelector('.refine-ai')) {
    if (!section) return;
    const hint = section.querySelector('[role="status"]');
    hint.hidden = aiReady();
    hint.textContent = aiHint();
    section.querySelector('button').disabled = !aiReady() || editingLocked() || !instruction.trim();
  }
  function renderAI(composition, selected) {
    const section = node('section', '', 'refine-section refine-ai');
    section.append(node('strong', ui('AI 精修提议', 'AI edit proposal')));
    const input = node('textarea');
    input.placeholder = ui('例如把标题改为「今日开幕」，再向右移 20 像素', 'Change the title to “Open today” and move it 20 px right');
    input.setAttribute('aria-label', ui('AI 精修要求', 'AI edit instructions'));
    input.maxLength = 4000;
    input.value = instruction;
    input.disabled = editingLocked();
    const hint = node('div', '', 'muted');
    hint.setAttribute('role', 'status');
    const submit = button(ui('生成精修提议', 'Suggest edits'), () => void work(async () => {
      proposal = undefined;
      const route = location.pathname;
      const base = draft;
      const context = await studio.context();
      const result = await request('/refine/suggest', {instruction: instruction.trim(), composition, target: selected,
        frame: context.frame, revision, values: base, model: selectedModel?.()});
      if (route !== location.pathname || draft !== base) throw Error(ui('合成或草稿已变化，请重新生成', 'Composition or draft changed. Try again.'));
      proposal = {...result, base, route};
    }), 'quiet');
    input.oninput = () => { instruction = input.value; submit.disabled = !aiReady() || editingLocked() || !instruction.trim(); };
    section.append(hint, input, submit);
    updateAI(section);
    if (!proposal) return section;
    const changes = node('ul', '', 'refine-changes');
    for (const {label, before, after} of proposal.changes) {
      const value = item => Array.isArray(item) ? item.join(', ') : String(item).slice(0, 240) || ui('（空）', '(empty)');
      changes.append(node('li', `${label} · ${value(before)} → ${value(after)}`));
    }
    section.append(changes);
    const actions = node('div', '', 'row');
    const fresh = () => proposal?.base === draft && proposal.route === location.pathname;
    const toggle = button(previewing ? ui('查看原草稿', 'Original draft') : ui('预览提议', 'Preview'), () => {
      if (busy || drag || !fresh()) return;
      previewing = !previewing;
      publish(previewing ? proposal.values : draft);
      paint(true);
    }, 'quiet');
    const apply = button(ui('接受到草稿', 'Accept into draft'), () => {
      if (busy || drag || !fresh()) return;
      const next = proposal.values;
      for (const id of textBuffers.keys()) {
        if (next.content?.[id]?.text !== draft.content?.[id]?.text) textBuffers.delete(id);
      }
      proposal = undefined;
      previewing = false;
      setDraft(next);
      paint(true);
    }, 'primary');
    toggle.disabled = apply.disabled = busy || !!drag || !fresh();
    const discard = button(ui('丢弃提议', 'Discard proposal'), () => {
      if (busy || drag) return;
      proposal = undefined;
      if (previewing) publish();
      previewing = false;
      paint(true);
    }, 'quiet');
    discard.disabled = busy || !!drag;
    actions.append(toggle, apply, discard);
    section.append(actions);
    if (!fresh()) section.append(node('p', ui('草稿已变化，请重新生成提议。', 'Draft changed. Generate a new proposal.'), 'muted'));
    return section;
  }
  function clearStalePreview() {
    if (!proposal) return;
    const stale = proposal.route !== location.pathname;
    if (!stale && !panel.hidden && !panel.closest('[hidden]')) return;
    if (stale) proposal = undefined;
    if (previewing) publish();
    previewing = false;
  }
  function paint(force = false) {
    clearStalePreview();
    if (panel.hidden) return;
    const config = adapter();
    const el = studio.element?.();
    const key = config ? positionId(el) : undefined;
    const target = key ? JSON.parse(el.dataset.studioAgentTarget) : null;
    const composition = config && catalog?.find(scene => `/${scene.id}` === location.pathname);
    const contentObject = composition?.objects.find(object => object.id === key);
    const meta = config?.version === 2 ? transformMeta(el) : null;
    const hierarchy = config?.version === 2 ? [...(preview()?.querySelectorAll('[data-remotion-agent-transform]') ?? [])]
      .flatMap(element => {
        if (!positionId(element) || !transformMeta(element)) return [];
        try { return [{element, name:JSON.parse(element.dataset.studioAgentTarget).name, key:positionId(element)}]; }
        catch { return []; }
      }) : [];
    const time = readTiming(preview());
    const events = time?.events ?? [];
    const event = events.find(e => e.id === eventId) ?? events[0];
    const dirty = !!draft && !equal(saved,draft);
    const state = JSON.stringify([composition?.id, config, time, key, target?.name, hierarchy.map(item => [item.key,item.name]), eventId, draft, busy, !!drag, !!loop, error, past.length, future.length, proposal, previewing]);
    const editingField = panel.querySelector('input:focus, textarea:focus, select:focus');
    if (!force && (state === snapshot || editingField)) return;
    snapshot = state;
    panel.replaceChildren();
    if (busy) panel.append(progress(draft ? ui('正在处理精修', 'Processing edits') : ui('正在读取精修参数', 'Loading edits')));
    if (!draft) {
      panel.append(node('p', busy ? ui('正在读取精修参数…', 'Loading edits…') : error || ui('当前项目未接入精修', 'Editing is unavailable for this project'), 'muted'));
      if (!busy) panel.append(button(ui('重新载入', 'Reload'), () => void work(load), 'quiet'));
      return;
    }
    const position = node('section', '', 'refine-section');
    position.append(node('strong', ui('位置与缩放', 'Position and scale')));
    if (hierarchy.length) {
      const picker = node('select');
      picker.setAttribute('aria-label', ui('选择组或子项', 'Select group or child'));
      picker.add(new Option(ui('选择组或子项', 'Select group or child'), ''));
      for (const {key: id, name, element} of hierarchy) {
        const descriptor = transformMeta(element);
        picker.add(new Option(`${descriptor.group ? ui('组 · ', 'Group · ') : descriptor.parentId ? '  ↳ ' : ''}${name || id}`, id));
      }
      picker.value = key ?? '';
      picker.disabled = editingLocked();
      picker.onchange = () => {
        const next = hierarchy.find(item => item.key === picker.value);
        if (next?.element.isConnected) studio.select(next.element);
        paint(true);
      };
      position.append(picker);
      const parent = hierarchy.find(item => item.key === meta?.parentId);
      if (parent) position.append(button(ui('选中父组', 'Select parent'), () => {
        if (!editingLocked() && parent.element.isConnected) studio.select(parent.element);
        paint(true);
      }, 'quiet'));
    }
    if (target) {
      position.append(node('div', target.name || target.id, 'muted'));
      const shown = previewing ? proposal.values : draft;
      const xy = positionOffset(shown.positions, key);
      const fields = node('div', '', 'refine-fields');
      for (const [i, axis] of [ui('X 偏移 (px)', 'X offset (px)'),ui('Y 偏移 (px)', 'Y offset (px)')].entries()) {
        fields.append(field(axis, xy[i], -4096, 4096, value => {
          const offset = [...positionOffset(draft.positions, key)]; offset[i] = value;
          setDraft(changePosition(key, offset));
        }));
      }
      if (meta?.scalable) fields.append(field(ui('等比缩放 (%)', 'Scale (%)'),scalePercent(shown,key),scaleMin,scaleMax,value => setDraft(changeScale(key,value))));
      position.append(fields);
    } else position.append(node('p', el ? ui('此对象未开放位置编辑', 'Position is read-only') : ui('未选中可移动实例', 'No movable instance selected'), 'muted'));
    panel.append(position);
    if (contentObject?.content) panel.append(renderContent(contentObject));
    if (event) {
      const timing = node('section', '', 'refine-section');
      timing.append(node('strong', ui('时间与节奏', 'Timing')));
      const picker = node('select');
      picker.setAttribute('aria-label',ui('时间事件', 'Event')); picker.disabled = editingLocked();
      for (const item of events) picker.add(new Option(item.name,item.id));
      picker.value = event.id;
      picker.onchange = () => { eventId = picker.value; paint(true); };
      const shown = previewing ? proposal.values : draft;
      const value = eventFrame(shown,event,event.legacyKey ? shown.landings[event.legacyKey] : undefined);
      timing.append(picker, node('div', [ui(`默认 ${event.base} 帧`, `Default frame ${event.base}`),event.context].filter(Boolean).join(' · '), 'muted'));
      function changeFrame(next) {
        if (!editingLocked()) setDraft(setEventFrame(draft, event, next));
      }
      const controls = node('div', '', 'refine-fields');
      controls.append(field(ui('事件帧', 'Event frame'),value,event.min,event.max,changeFrame));
      const playback = node('div', '', 'row');
      for (const [label,delta] of [[ui('提前 1 帧', '1 frame earlier'),-1],[ui('延后 1 帧', '1 frame later'),1]]) {
        const stepButton=button(label,()=>changeFrame(value+delta),'quiet');
        stepButton.disabled=editingLocked() || value+delta<event.min || value+delta>event.max;
        playback.append(stepButton);
      }
      playback.append(button(ui('定位事件', 'Go to event'), () => void work(async () => {
        if (loop) { clearTimeout(loop.timer); loop = undefined; }
        await studio.pause(); await studio.seek(value);
      }), 'quiet'), button(loop ? ui('停止循环', 'Stop loop') : ui('循环预览', 'Loop'), () => void work(() => toggleLoop(event,value,time.duration)), 'quiet'));
      timing.append(controls, playback);
      panel.append(timing);
    }
    const toolbar = node('div', '', 'row refine-toolbar');
    const undoButton = button('↶', undo, 'quiet icon');
    undoButton.title = ui('撤销草稿操作（Ctrl+Z / ⌘Z）', 'Undo (Ctrl+Z / ⌘Z)');
    undoButton.setAttribute('aria-label', ui('撤销草稿操作', 'Undo'));
    undoButton.setAttribute('aria-keyshortcuts', 'Control+Z Meta+Z');
    undoButton.disabled = editingLocked() || !past.length;
    const redoButton = button('↷', redo, 'quiet icon');
    redoButton.title = ui('重做草稿操作（Ctrl+Shift+Z / ⌘⇧Z / Ctrl+Y）', 'Redo (Ctrl+Shift+Z / ⌘⇧Z / Ctrl+Y)');
    redoButton.setAttribute('aria-label', ui('重做草稿操作', 'Redo'));
    redoButton.setAttribute('aria-keyshortcuts', 'Control+Shift+Z Meta+Shift+Z Control+Y');
    redoButton.disabled = editingLocked() || !future.length;
    const discard = button(ui('放弃草稿', 'Discard draft'), () => void work(load), 'quiet');
    const save = button(ui('保存精修', 'Save edits'), saveDraft, 'primary');
    discard.disabled = save.disabled = editingLocked() || !dirty;
    toolbar.append(undoButton,redoButton,discard,save);
    const status = node('div', error || (busy ? ui('正在处理…', 'Working…') : previewing ? ui('正在预览 AI 提议', 'Previewing AI proposal') : dirty ? ui('未保存草稿', 'Unsaved draft') : ui('无未保存改动', 'All changes saved')), error ? 'error' : 'muted');
    status.setAttribute('role', 'status');
    if (composition) panel.append(renderAI(composition.id, key));
    const footer = node('div', '', 'refine-footer');
    footer.append(toolbar, status);
    panel.append(footer);
  }
  function startDrag(event, hit, scaling = false) {
    if (!hit) return;
    const linked = hit.dataset.remotionAgentEvent;
    if (linked !== undefined) { eventId = linked; paint(true); }
    const key = positionId(hit);
    if (!draft || editingLocked() || !key) return;
    const layered=layers.pick(event,key,scaling);
    if(event.type==='keydown'||event.button!==0||!event.isPrimary||event.shiftKey&&layered)return;
    const meta = adapter();
    const rect = preview()?.getBoundingClientRect();
    const metaTransform = meta?.version === 2 ? transformMeta(hit) : null;
    if (scaling && !metaTransform?.scalable) return;
    if (!meta?.width || !meta.height || !rect?.width || !rect.height) return;
    const d = {key, id:event.pointerId, x:event.clientX, y:event.clientY, original:draft, route:location.pathname,
      sx:meta.width/rect.width, sy:meta.height/rect.height, start:positionOffset(draft.positions, key)};
    const parentScale = metaTransform?.parentScale ?? 1;
    const vx = (d.x-rect.left)*d.sx-(metaTransform?.pivot[0] ?? 0);
    const vy = (d.y-rect.top)*d.sy-(metaTransform?.pivot[1] ?? 0);
    const length = vx*vx+vy*vy;
    if (scaling && length < 1) return;
    drag = d;
    function move(e) {
      if (e.pointerId !== d.id || location.pathname !== d.route) return;
      const dx = e.clientX-d.x, dy = e.clientY-d.y;
      if (!d.moved && Math.hypot(dx,dy) < 3) return;
      if (!d.moved) void Promise.resolve().then(() => studio.pause()).catch(() => {});
      d.moved = true;
      if (loop) { clearTimeout(loop.timer); loop = undefined; }
      draft = layered ? layers.move(d.original,key,scaling?0:dx*d.sx,scaling?0:dy*d.sy,scaling?1+(vx*dx*d.sx+vy*dy*d.sy)/length:1) : scaling
        ? changeScale(key,integer(scalePercent(d.original,key)*(1+(vx*dx*d.sx+vy*dy*d.sy)/length),scaleMin,scaleMax),d.original)
        : changePosition(key,[integer(d.start[0]+dx*d.sx/parentScale,-4096,4096),integer(d.start[1]+dy*d.sy/parentScale,-4096,4096)],d.original);
      publish();
      e.preventDefault(); e.stopImmediatePropagation();
    }
    function end(e) {
      if (e?.pointerId !== undefined && e.pointerId !== d.id) return;
      window.removeEventListener('pointermove',move,true);
      window.removeEventListener('pointerup',end,true);
      window.removeEventListener('pointercancel',end,true);
      window.removeEventListener('blur',end,true);
      drag = undefined;
      if (d.moved) {
        if (e?.type === 'pointerup' && location.pathname === d.route) setDraft(draft,d.original);
        else { draft = d.original; publish(); }
        if (e?.type === 'pointerup') { e.preventDefault(); e.stopImmediatePropagation(); }
      }
      paint(true);
    }
    window.addEventListener('pointermove',move,true);
    window.addEventListener('pointerup',end,true);
    window.addEventListener('pointercancel',end,true);
    window.addEventListener('blur',end,true);
  }
  return {paint, updateAI, open: () => { if (!draft) void work(load); else paint(true); }, init: () => void work(load), startDrag, undo, redo, clearStalePreview,
    reloadBlocked: () => editingLocked() || !!proposal || !!instruction || textBuffers.size > 0,
    dirty: () => !!draft && !equal(saved,draft)};
}
