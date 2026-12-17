import {ui} from './language.mjs';
const storageKey = 'remotion-studio-agent:panel-layout:v1';
const defaultWidth = 380;
const minWidth = 320;
const maxSidebarWidth = 620;
const studioMinWidth = 760;
const clamp = (value, min, max) => Math.max(min, Math.min(max, Math.round(value)));

export function panelPreferences(value) {
  return {
    mode: ['left', 'right', 'float'].includes(value?.mode) ? value.mode : 'right',
    width: Number.isFinite(value?.width) ? clamp(value.width, minWidth, maxSidebarWidth) : defaultWidth,
    x: Number.isFinite(value?.x) ? value.x : undefined,
    y: Number.isFinite(value?.y) ? value.y : undefined,
  };
}

// Keep the preferred geometry intact while a smaller window temporarily constrains it.
export function panelBounds(preferences, viewportWidth, viewportHeight) {
  const maxWidth = Math.min(maxSidebarWidth, viewportWidth - studioMinWidth);
  const dockable = maxWidth >= minWidth;
  const mode = dockable ? preferences.mode : 'float';
  if (mode !== 'float') {
    const width = Math.min(preferences.width, maxWidth);
    return {mode, dockable, width, maxWidth, height: viewportHeight, x: mode === 'left' ? 0 : viewportWidth - width, y: 0};
  }
  const gap = 8;
  const width = Math.min(410, Math.max(0, viewportWidth - gap * 2));
  const height = Math.min(610, Math.max(0, viewportHeight - gap * 2));
  const x = clamp(preferences.x ?? viewportWidth - width - 14, gap, viewportWidth - width - gap);
  const y = clamp(preferences.y ?? 44, gap, viewportHeight - height - gap);
  return {mode, dockable, width, height, x, y};
}

export function setupPanelLayout({host, shell, head, headings, picker, toggle, workspace, topInset = 0, preferredWidth = defaultWidth}) {
  const key = workspace ? 'vidbricks:editor:layout' : storageKey;
  const defaults = {width: preferredWidth};
  let preferences;
  try { preferences = panelPreferences(JSON.parse(localStorage.getItem(key)) ?? defaults); }
  catch { preferences = panelPreferences(defaults); }
  let bounds;
  let drag;
  const studioStyle = document.createElement('style');
  document.head.append(studioStyle);
  const divider = document.createElement('div');
  divider.className = 'divider';
  divider.tabIndex = 0;
  divider.title = ui('拖动或用左右方向键调整宽度，双击恢复默认宽度', 'Drag or use arrow keys to resize. Double-click to reset.');
  divider.setAttribute('role', 'separator');
  divider.setAttribute('aria-label', ui('调整侧栏宽度', 'Resize sidebar'));
  divider.setAttribute('aria-orientation', 'vertical');
  divider.setAttribute('aria-controls', shell.id);
  divider.setAttribute('aria-valuemin', minWidth);
  host.shadowRoot.append(divider);
  picker.setAttribute('aria-label', ui('面板位置', 'Panel position'));
  const left = new Option(ui('左侧栏', 'Left'), 'left');
  const right = new Option(ui('右侧栏', 'Right'), 'right');
  picker.append(left, right, new Option(ui('浮窗', 'Float'), 'float'), new Option(ui('恢复默认', 'Reset'), 'reset'));
  headings.title = ui('拖动移动面板，浮窗模式下也可使用方向键', 'Drag to move. Use arrow keys in floating mode.');

  function render(next = preferences) {
    bounds = panelBounds(next, innerWidth, innerHeight - topInset);
    const {mode, width, height, x, y, dockable} = bounds;
    const docked = !shell.hidden && mode !== 'float';
    host.dataset.mode = mode;
    toggle.hidden = !shell.hidden;
    divider.hidden = !docked;
    left.disabled = right.disabled = !dockable;
    picker.value = mode;
    picker.title = dockable ? ui('面板位置', 'Panel position') : ui('窗口较窄，暂时使用浮窗。加宽窗口后可停靠。', 'Window too narrow to dock. Widen it to restore docking.');
    headings.tabIndex = mode === 'float' ? 0 : -1;
    Object.assign(host.style, {
      left: x + 'px', top: (y + topInset) + 'px',
      width: shell.hidden ? '0' : width + 'px', height: shell.hidden ? '0' : height + 'px',
    });

    // Give Remotion's absolutely positioned editor a containing block, including its timeline.
    // Removing the rule on collapse leaves the original Studio styles untouched.
    const start = mode === 'left' ? width : 0;
    const end = mode === 'right' ? width : 0;
    if (workspace) {
      workspace.style.inset = docked ? `${topInset}px ${end}px 0 ${start}px` : `${topInset}px 0 0`;
    }
    const css = !workspace && docked ? `
      #__remotion-studio-container{position:absolute;inset:0 ${end}px 0 ${start}px}
      #agent-layers{--agent-left:${start}px;--agent-right:${end}px}
    ` : '';
    if (studioStyle.textContent !== css) studioStyle.textContent = css;
    if (docked) {
      divider.setAttribute('aria-valuenow', width);
      divider.setAttribute('aria-valuemax', bounds.maxWidth);
    }
  }
  function save(next) {
    preferences = panelPreferences(next);
    render();
    try { localStorage.setItem(key, JSON.stringify(preferences)); }
    catch { /* Private browsing can disable storage. Keep the in-memory layout. */ }
  }
  picker.onchange = () => save(picker.value === 'reset' ? defaults : {...preferences, mode: picker.value});
  divider.ondblclick = () => save({...preferences, width: preferredWidth});

  function adjust(base, resize, dx, dy) {
    if (resize) {
      const width = clamp(base.width + (base.mode === 'left' ? dx : -dx), minWidth, base.maxWidth);
      return {...preferences, width};
    }
    const {x, y} = panelBounds({mode: 'float', x: base.x + dx, y: base.y + dy}, innerWidth, innerHeight - topInset);
    return {...preferences, mode: base.dockable ? 'float' : preferences.mode, x, y};
  }
  function updateLayout() {
    if (drag) {
      const {handle, id} = drag;
      drag = undefined;
      if (handle.hasPointerCapture(id)) handle.releasePointerCapture(id);
      delete host.dataset.dragging;
    }
    render();
  }
  for (const handle of [head, divider]) {
    const resize = handle === divider;
    handle.onpointerdown = event => {
      if (drag || event.button !== 0 || !event.isPrimary || event.target.closest('button,select')) return;
      handle.setPointerCapture(event.pointerId);
      drag = {handle, id: event.pointerId, base: bounds, x: event.clientX, y: event.clientY};
    };
    handle.onpointermove = event => {
      if (drag?.id !== event.pointerId) return;
      const dx = event.clientX - drag.x, dy = event.clientY - drag.y;
      if (!drag.next && Math.hypot(dx, dy) < 4) return;
      host.dataset.dragging = resize ? 'resize' : 'move';
      drag.next = adjust(drag.base, resize, dx, dy);
      render(drag.next);
    };
    handle.onpointerup = event => {
      if (drag?.id !== event.pointerId) return;
      const {next} = drag;
      drag = undefined;
      delete host.dataset.dragging;
      if (next) save(next);
    };
    handle.onlostpointercapture = handle.onpointercancel = event => {
      if (drag?.id === event.pointerId) updateLayout();
    };
    const keyboard = resize ? divider : headings;
    keyboard.onkeydown = event => {
      if (drag || (!resize && bounds.mode !== 'float')) return;
      const delta = {ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1]}[event.key];
      if (!delta || (resize && delta[1])) return;
      event.preventDefault();
      save(adjust(bounds, resize, delta[0] * 10, delta[1] * 10));
    };
  }
  window.addEventListener('resize', updateLayout);
  window.addEventListener('blur', () => { if (drag) updateLayout(); });
  window.addEventListener('keydown', event => {
    if (drag && event.key === 'Escape') {
      event.preventDefault();
      event.stopImmediatePropagation();
      updateLayout();
    }
  }, true);
  render();
  return updateLayout;
}
