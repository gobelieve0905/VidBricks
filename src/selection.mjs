import {ui} from './language.mjs';
import {transformMeta} from './transform.mjs';

const allowed = new Set(['get_selection', 'get_composition', 'get_sequences', 'seek_to_frame', 'get_playback_state', 'play', 'pause']);

export function createStudioAdapter(onCanvasPick, onScale) {
  const tools = new Map();
  const native = document.modelContext;
  const adapter = {
    registerTool(tool, options) {
      if (allowed.has(tool.name)) {
        tools.set(tool.name, tool);
        options?.signal?.addEventListener('abort', () => {
          if (tools.get(tool.name) === tool) tools.delete(tool.name);
        }, {once: true});
      }
      if (native) return native.registerTool(tool, options);
    },
    unregisterTool(name) {
      tools.delete(name);
      if (native) return native.unregisterTool?.(name);
    },
  };
  try { Object.defineProperty(document, 'modelContext', {configurable: true, value: adapter}); }
  catch { /* The composition and manual selector are still usable. */ }

  let marked = null;
  let nativeSignature = null;
  let markedElement;
  let markedRaw;
  let outlineFrame;
  const overlay = document.createElement('div');
  overlay.setAttribute('data-remotion-agent-selection', '');
  Object.assign(overlay.style, {position: 'fixed', inset: '0', pointerEvents: 'none', zIndex: '2147481999'});
  const highlight = document.createElement('div');
  highlight.setAttribute('aria-hidden', 'true');
  highlight.setAttribute('data-remotion-agent-highlight', '');
  Object.assign(highlight.style, {
    position: 'absolute', boxSizing: 'border-box', border: '2px solid #ffc757',
  });
  const label = document.createElement('span');
  label.setAttribute('role', 'status');
  label.setAttribute('data-remotion-agent-selection-label', '');
  Object.assign(label.style, {
    position: 'absolute', boxSizing: 'border-box', padding: '2px 7px',
    border: '1px solid #ffc757', borderLeftWidth: '3px', borderRadius: '4px',
    background: '#17171d', color: '#fff', font: '600 13px/1.35 system-ui, sans-serif',
    whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
  });
  const handle = document.createElement('button');
  handle.type = 'button';
  handle.setAttribute('aria-label', ui('等比缩放（数值调整见精修面板）', 'Scale proportionally (adjust values in Edit)'));
  handle.setAttribute('data-remotion-agent-scale-handle', '');
  handle.title = ui('拖动等比缩放', 'Drag to scale');
  handle.hidden = true;
  handle.tabIndex = -1;
  Object.assign(handle.style,{position:'absolute',width:'14px',height:'14px',padding:'0',border:'2px solid #201912',
    borderRadius:'3px',background:'#ffc757',pointerEvents:'auto',touchAction:'none'});
  handle.onpointerdown = event => {
    if (event.button !== 0) return;
    event.preventDefault(); event.stopImmediatePropagation();
    onScale?.(event, markedElement);
  };
  const moveHandle=document.createElement('button');
  moveHandle.type='button';moveHandle.textContent='✥';moveHandle.title=ui('拖动移动选中图层', 'Drag to move selected layer');moveHandle.setAttribute('aria-label',ui('移动选中图层', 'Move selected layer'));moveHandle.setAttribute('data-remotion-agent-move-handle','');
  Object.assign(moveHandle.style,{position:'absolute',width:'24px',height:'24px',padding:0,border:'1px solid #ffc757',borderRadius:'4px',background:'#242b33',color:'#ffc757',pointerEvents:'auto',touchAction:'none',cursor:'move'});
  moveHandle.onpointerdown=event=>{if(event.button!==0)return;event.preventDefault();event.stopImmediatePropagation();onCanvasPick?.(event,markedElement)};
  overlay.append(highlight, label, handle,moveHandle);
  function clearMark() {
    if (outlineFrame !== undefined) cancelAnimationFrame(outlineFrame);
    outlineFrame = undefined;
    overlay.remove();
    markedElement = undefined;
    markedRaw = undefined;
    marked = null;
  }
  function positionHighlight() {
    outlineFrame = undefined;
    if(marked?.route===location.pathname&&(!markedElement?.isConnected||markedElement.dataset.studioAgentTarget!==markedRaw)){
      const next=[...document.querySelectorAll('[data-studio-agent-target]')].find(el=>{try{return JSON.parse(el.dataset.studioAgentTarget).id===marked.id}catch{return false}});
      if(next){markedElement=next;markedRaw=next.dataset.studioAgentTarget;label.textContent=JSON.parse(markedRaw).name??marked.name}
    }
    if (!markedElement?.isConnected || marked?.route !== location.pathname) {
      clearMark();
      return;
    }
    // An SVG path's own outline inherits its transform. Draw in viewport pixels instead.
    const {left, top, right, bottom, width, height} = markedElement.getBoundingClientRect();
    const preview = markedElement.closest('[data-studio-agent-preview]')?.getBoundingClientRect();
    const viewport = markedElement.closest('.remotion-studio-composition-container')?.parentElement?.getBoundingClientRect();
    const x1 = Math.max(0, preview?.left ?? 0, viewport?.left ?? 0);
    const y1 = Math.max(0, preview?.top ?? 0, viewport?.top ?? 0);
    const x2 = Math.min(window.innerWidth, preview?.right ?? Infinity, viewport?.right ?? Infinity);
    const y2 = Math.min(window.innerHeight, preview?.bottom ?? Infinity, viewport?.bottom ?? Infinity);
    overlay.hidden = width <= 0 || height <= 0 || x1 >= x2 || y1 >= y2 ||
      left >= x2 || right <= x1 || top >= y2 || bottom <= y1;
    if (!overlay.hidden) {
      Object.assign(highlight.style, {
        left: `${left}px`, top: `${top}px`, width: `${width}px`, height: `${height}px`,
        clipPath: `inset(${Math.max(0, y1 - top)}px ${Math.max(0, right - x2)}px ${Math.max(0, bottom - y2)}px ${Math.max(0, x1 - left)}px)`,
      });
      const corners = [[right,bottom,'nwse-resize'],[left,top,'nwse-resize'],[right,top,'nesw-resize'],[left,bottom,'nesw-resize']];
      const corner = transformMeta(markedElement)?.scalable && corners.find(([x,y]) => x>=x1+7 && x<=x2-7 && y>=y1+7 && y<=y2-7);
      handle.hidden = !corner;
      if (corner) Object.assign(handle.style,{left:`${corner[0]-7}px`,top:`${corner[1]-7}px`,cursor:corner[2]});
      Object.assign(moveHandle.style,{left:`${Math.max(x1+2,Math.min(x2-26,left))}px`,top:`${Math.max(y1+2,Math.min(y2-26,top))}px`});
      moveHandle.hidden=!transformMeta(markedElement);
      const gap = 5;
      label.style.maxWidth = `${Math.max(0, x2 - x1 - gap * 2)}px`;
      const {width: labelWidth, height: labelHeight} = label.getBoundingClientRect();
      const center = (Math.max(left, x1) + Math.min(right, x2)) / 2;
      const above = top - labelHeight - gap;
      const below = bottom + gap;
      label.style.visibility = x2 - x1 < gap * 2 + 24 || y2 - y1 < labelHeight + gap * 2 ? 'hidden' : '';
      label.style.left = `${Math.max(x1 + gap, Math.min(center - labelWidth / 2, x2 - labelWidth - gap))}px`;
      label.style.top = `${above >= y1 + gap ? above : below + labelHeight <= y2 - gap ? below : y1 + gap}px`;
    }
    outlineFrame = requestAnimationFrame(positionHighlight);
  }
  document.addEventListener('pointerdown', event => {
    if (!(event.target instanceof Element) || event.composedPath().some(node => node?.id === 'agent-layers' || node?.id === 'remotion-agent-panel' || node === handle || node===moveHandle)) return;
    if (event.button !== 0) return;
    const target = event.target.closest('[data-studio-agent-target]');
    const outline = event.target.closest('[data-remotion-canvas-outline-key]');
    const hit = target ?? (outline && document.elementsFromPoint(event.clientX, event.clientY)
      .map(element => element.closest('[data-studio-agent-target]')).find(Boolean));
    if (!hit) { clearMark(); return; }
    if (selectTarget(event, hit)) onCanvasPick?.(event, hit);
  }, true);
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && marked && !event.defaultPrevented) {
      clearMark();
      return;
    }
    if (event.repeat || (event.key !== 'Enter' && event.key !== ' ') || !(event.target instanceof Element)) return;
    const hit = event.target.closest('[data-studio-agent-target]');
    if(hit&&selectTarget(event,hit))onCanvasPick?.(event,hit);
  }, true);

  function selectTarget(event, hit) {
    try {
      const {id,name,component,source,instance}=JSON.parse(hit.dataset.studioAgentTarget);
      if(typeof id!=='string'||!id){clearMark();return}
      clearMark();
      const displayName=[name,component,id].find(value=>typeof value==='string'&&value.trim());
      marked={id,name:displayName,component,source,instance,route:location.pathname};
      markedElement = hit;
      markedRaw = hit.dataset.studioAgentTarget;
      label.textContent = displayName;
      document.body.append(overlay);
      positionHighlight();
      nativeSignature = null;
      event?.preventDefault();
      event?.stopImmediatePropagation();
      return true;
    } catch { clearMark(); }
  }

  async function context() {
    const compositionFromPath = decodeURIComponent(location.pathname.slice(1));
    const fallback = {composition: compositionFromPath || undefined, native: false};
    try {
      const selection = await tools.get('get_selection')?.execute({});
      if (!selection) return {...fallback, target: marked?.route === location.pathname ? marked : undefined};
      const composition = selection.currentContent?.compositionId;
      const signature = JSON.stringify(selection.selectedItems);
      if (marked && (!markedElement?.isConnected || marked.route !== location.pathname || (nativeSignature !== null && nativeSignature !== signature))) clearMark();
      nativeSignature = signature;
      const selectedId = selection.selectedItems?.[0]?.sequenceId;
      let track;
      if (selectedId && selection.selectedItems.length === 1 && !marked) {
        const {sequences = []} = await tools.get('get_sequences')?.execute({}) ?? {};
        track = sequences.find(sequence => sequence.sequenceId === selectedId);
      }
      return {native: true, composition, frame: selection.currentFrame,
        target: marked?.route === location.pathname ? marked : track && {id: selectedId, name: track.name, source: track.stack?.slice(0, 2500)},
        sourceContext: selection.currentSelection?.slice(0, 5000)};
    } catch { return fallback; }
  }
  return {context, clear:clearMark, select: hit => selectTarget(null, hit), element: () => markedElement, seek: frame => tools.get('seek_to_frame')?.execute({frame}),
    playback: () => tools.get('get_playback_state')?.execute({}),
    pause: () => tools.get('pause')?.execute({}), play: () => tools.get('play')?.execute({})};
}
