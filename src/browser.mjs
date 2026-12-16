import {ui, initializeLanguage} from './language.mjs';
import {createStudioAdapter} from './selection.mjs';
import {positionId} from './position.mjs';
import {styles} from './styles.mjs';
import {setupPanelLayout} from './panel-layout.mjs';
import {createRefinement} from './refine.mjs';
import {turnModel, sessionModel, formatModel} from './models.mjs';

const active = ['queued', 'running', 'stopping'];
const modelKey = ({provider, id}) => JSON.stringify([provider, id]);

function node(tag, value, className) {
  const element = document.createElement(tag);
  if (value) element.textContent = value;
  if (className) element.className = className;
  return element;
}
function progress(label) {
  const bar = node('progress');
  bar.setAttribute('aria-label', label);
  return bar;
}
function button(label, action, className) {
  const element = node('button', label, className);
  element.type = 'button';
  element.onclick = action;
  return element;
}

export function mount(endpoint, preference = 'zh', session = 'default') {
  if (!['localhost', '127.0.0.1'].includes(location.hostname)) return;
  const locale = initializeLanguage(preference, session);
  const statusNames = {queued: ui('排队中', 'Queued'), running: ui('运行中', 'Running'), stopping: ui('正在停止', 'Stopping'), stopped: ui('已停止', 'Stopped'), review: ui('待应用', 'Review'), applied: ui('已应用', 'Applied'), done: ui('已完成', 'Done'), failed: ui('失败', 'Failed'), interrupted: ui('已中断', 'Interrupted')};
  const statuses = key => statusNames[key] ?? key;
  const credentials = new URLSearchParams(location.hash.slice(1));
  const incoming = credentials.get('remotion-agent');
  const resume = credentials.get('session');
  const key = 'remotion-studio-agent-binding';
  if (incoming && /^[a-f0-9]{64}$/.test(incoming)) {
    sessionStorage.setItem(key, incoming);
    credentials.delete('remotion-agent');
    credentials.delete('session');
    const hash = credentials.toString();
    history.replaceState(history.state, '', location.pathname + location.search + (hash ? `#${hash}` : ''));
  }
  const token = sessionStorage.getItem(key);
  let refine;
  let historyRoute;
  function isRefinementTarget(element) {
    return element?.closest?.('[data-remotion-agent-refine]') &&
      (positionId(element) || element.hasAttribute('data-remotion-agent-event'));
  }
  function pickRefinement(event, hit, scaling = false) {
    if (isRefinementTarget(hit)) {
      hit.focus?.({preventScroll: true});
      historyRoute = location.pathname;
    }
    refine?.startDrag(event, hit, scaling);
  }
  const studio = createStudioAdapter(pickRefinement, (event, hit) => pickRefinement(event, hit, true));
  const activeSessionKey = `${key}:session:${token ?? ''}`;
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, {once: true});
  else start();

  function start() {
    if (document.getElementById('remotion-agent-panel')) return;
    const host = node('aside');
    host.id = 'remotion-agent-panel';
    const shadow = host.attachShadow({mode: 'open'});
    const toggle = button(ui('精修与对话', 'Edit & chat'), () => {
      const focusPanel = shadow.activeElement === toggle;
      shell.hidden = !shell.hidden;
      toggle.setAttribute('aria-expanded', String(!shell.hidden));
      updateLayout();
      if (!shell.hidden && focusPanel) placement.focus({preventScroll: true});
      if (!shell.hidden) { if (screen === 'refine') refine.open(); void refresh(); }
    }, 'toggle');
    toggle.setAttribute('aria-expanded', 'false');
    toggle.setAttribute('aria-controls', 'remotion-agent-shell');
    const shell = node('section', '', 'shell');
    shell.id = 'remotion-agent-shell';
    shell.setAttribute('aria-label', 'VidBricks');
    shell.hidden = true;
    const title = node('strong', 'VidBricks');
    const projectLabel = node('div', '', 'muted project');
    const head = node('header');
    const headings = node('div', '', 'identity');
    headings.append(title, projectLabel);
    const reload = button(ui('检测 Pi', 'Check Pi'), loadModels, 'quiet');
    const collapse = button('−', () => { toggle.click(); toggle.focus(); }, 'icon quiet');
    for (const [control, name] of [[reload, ui('检测 Pi 与刷新模型', 'Check Pi and refresh models')], [collapse, ui('收起面板', 'Collapse panel')]]) {
      control.title = name;
      control.setAttribute('aria-label', name);
    }
    const headerActions = node('div', '', 'row');
    const placement = node('select', '', 'placement');
    headerActions.append(reload, placement, collapse);
    head.append(headings, headerActions);
    const navigation = node('nav');
    const status = node('div', '', 'error');
    status.setAttribute('role', 'status');
    const content = node('div', '', 'content');
    const refinePanel = node('div', '', 'content refine-panel');
    refinePanel.hidden = true;
    refine = createRefinement({studio, request, panel: refinePanel, node, button, progress,
      aiReady: () => !!(model.value || defaultModel),
      aiHint: () => hint.textContent,
      selectedModel: () => {
        const item = models.find(item => modelKey(item) === model.value);
        return item ? `${item.provider}/${item.id}` : undefined;
      }});
    // The panel replaces controls as history changes, so keep scope until focus or a click moves elsewhere.
    window.addEventListener('pointerdown', event => {
      historyRoute = event.composedPath().includes(refinePanel) ? location.pathname : undefined;
    }, true);
    window.addEventListener('focusin', event => {
      const path = event.composedPath();
      historyRoute = path.includes(refinePanel) || isRefinementTarget(path[0]) ? location.pathname : undefined;
    }, true);
    window.addEventListener('keydown', event => {
      if (historyRoute !== location.pathname || event.defaultPrevented || !event.cancelable || event.isComposing ||
          event.altKey || event.ctrlKey === event.metaKey) return;
      const key = event.key.toLowerCase();
      if (key !== 'z' && !(key === 'y' && event.ctrlKey && !event.shiftKey)) return;
      if (event.composedPath().some(element => element.isContentEditable || element.matches?.('input, textarea, select, [role="textbox"], [role="spinbutton"]'))) return;
      const redo = key === 'y' || event.shiftKey;
      if (!(redo ? refine.redo() : refine.undo())) return;
      event.preventDefault();
      event.stopImmediatePropagation();
    }, true);
    const sessionBar = node('div', '', 'session-bar');
    const description = node('div', '', 'session-heading');
    const subject = node('strong', '', 'subject');
    const modelText = node('div', '', 'session-model');
    const nextModel = node('div', '', 'session-model next-model');
    description.append(subject, modelText, nextModel);
    sessionBar.append(description, button(ui('＋ 新建', '＋ New'), () => { chooseSession(undefined); text.focus(); }, 'quiet new-session'));
    const composer = node('form', '', 'composer');
    const target = node('div', ui('未选中合成', 'No composition selected'), 'selection');
    const details = node('div', '', 'composer-tools');
    const model = node('select');
    model.setAttribute('aria-label', ui('响应模型', 'Model'));
    model.add(new Option(ui('跟随 Pi 配置', 'Use Pi settings'), ''));
    const scope = node('select');
    scope.setAttribute('aria-label', ui('修改范围', 'Scope'));
    scope.add(new Option(ui('仅此实例', 'This instance'), 'instance'));
    scope.add(new Option(ui('共享组件', 'Shared component'), 'shared'));
    const text = node('textarea');
    text.placeholder = ui('描述要改的画面或节奏…', 'Describe a visual or timing change…');
    text.setAttribute('aria-label', ui('修改要求', 'Instructions'));
    text.maxLength = 8000;
    const hint = node('div', ui('可先输入要求，发送前请点击上方「检测 Pi」。', 'You can type now. Select Check Pi before sending.'), 'muted');
    hint.setAttribute('role', 'status');
    const send = node('button', ui('发送给 Pi', 'Send to Pi'), 'primary');
    send.type = 'submit';
    details.append(model, scope, send);
    send.disabled = true;
    composer.append(target, hint, text, details);
    const actionProgress = progress(ui('正在处理请求', 'Processing request'));
    actionProgress.hidden = true;
    shell.append(head, navigation, actionProgress, status, sessionBar, content, refinePanel, composer);
    shadow.append(node('style', styles), shell, toggle);
    document.body.append(host);
    const updateLayout = setupPanelLayout({host, shell, head, headings, picker: placement, toggle});

    let data;
    let loadedHistoryProject;
    let historyQuery = '';
    let browseProject;
    let sessionId = resume && /^[a-f0-9-]{36}$/.test(resume) ? resume : sessionStorage.getItem(activeSessionKey) ?? undefined;
    let screen = sessionId ? 'chat' : 'refine';
    if (sessionId) sessionStorage.setItem(activeSessionKey, sessionId);
    let expanded;
    let snapshotKey;
    let pending = false;
    let refreshVersion = 0;
    let refreshing = false;
    let models = [];
    let defaultModel;
    let context = {};
    const nav = new Map();
    for (const [mode, label] of [['chat', ui('对话', 'Chat')], ['refine', ui('精修', 'Edit')], ['history', ui('历史', 'History')], ['tasks', ui('任务', 'Tasks')]]) {
      const tab = button(label, () => {
        screen = mode;
        historyRoute = mode === 'refine' ? location.pathname : undefined;
        repaint(true);
        if (mode === 'refine') refine.open();
        else void refresh(true);
      });
      nav.set(mode, tab);
      navigation.append(tab);
    }
    const language = node('select', '', 'language');
    language.setAttribute('aria-label', '语言 / Language');
    language.add(new Option('简体中文', 'zh'));
    language.add(new Option('English', 'en'));
    language.value = locale.language;
    language.onchange = () => {
      const next = language.value;
      language.value = locale.language;
      if (pending || refine.dirty() || refine.reloadBlocked() || text.value) {
        report(ui('请先保存或放弃草稿，处理未发送的输入并结束当前操作，再切换语言。',
          'Save or discard edits, clear unsent input and finish the current action before switching languages.'));
        return;
      }
      if (!window.confirm(next === 'en' ? 'Reload Studio in English?' : '重新加载 Studio 并切换到简体中文？')) return;
      sessionStorage.setItem(locale.key, next);
      location.reload();
    };
    navigation.append(language);
    function report(error = '') { status.textContent = error.message || error; }
    const projectName = id => data?.projects.find(project => project.id === id)?.name ?? '';
    async function request(route, payload = {}) {
      if (!token) throw Error(ui('请打开项目启动命令给出的 VidBricks 链接。', 'Open the VidBricks link printed by the project launch command.'));
      const response = await fetch(endpoint + route, {method: 'POST', headers: {Authorization: `Bearer ${token}`, 'Content-Type': 'application/json'},
        body: JSON.stringify(payload), signal: AbortSignal.timeout(route === '/refine/suggest' ? 125_000 : route === '/open' ? 28_000 : 18_000)});
      const result = await response.json();
      if (!response.ok) throw Error(result.error);
      return result;
    }
    async function action(run) {
      if (pending) return;
      pending = true;
      actionProgress.hidden = false;
      send.disabled = true;
      report();
      try { await run(); }
      catch (error) { report(error); }
      finally { pending = false; actionProgress.hidden = true; updateAI(); }
    }
    function updateAI(){
      const ready=!!(model.value||defaultModel);
      send.disabled = pending || !ready;
      hint.hidden = ready;
      refine.updateAI();
    }
    async function loadModels() {
      await action(async () => {
        const prior = model.value;
        models = [];
        defaultModel = undefined;
        model.replaceChildren(new Option(ui('检测中…', 'Checking…'), ''));
        reload.disabled = true;
        hint.textContent = ui('正在检测 Pi…', 'Checking Pi…');
        updateAI();
        try {
          const result = await request('/models');
          models = result.models;
          defaultModel = result.selected;
          for (const item of models) model.add(new Option(formatModel(item), modelKey(item)));
          if (models.some(item => modelKey(item) === prior)) model.value = prior;
          hint.textContent = models.length ? ui('请在「对话」中选择响应模型。', 'Choose a model in Chat.')
            : `${result.source || 'Pi'} · ${ui('请在「插件与工具」中检查 Pi 安装，在 Pi 终端用 /login、/model 配置后重新检测。', 'Check Pi in Tools, then use /login and /model in the Pi terminal and retry.')}`;
        } catch (error) {
          hint.textContent = ui('检测失败，请检查 Pi 安装及配置后重新检测。', 'Check the Pi installation and settings, then try again.');
          throw error;
        } finally {
          reload.disabled = false;
          updateModelDisplay(currentSession());
        }
      });
    }
    async function refresh(immediate = false) {
      if (refreshing && !immediate) return;
      const version = ++refreshVersion;
      refreshing = true;
      try {
        const project = screen === 'history' ? browseProject : undefined;
        const next = await request('/state', project === 'all' ? {all: true} : {project});
        if (version !== refreshVersion || project !== (screen === 'history' ? browseProject : undefined)) return;
        data = next;
        loadedHistoryProject = project || next.current;
        repaint();
      } catch (error) { if (version === refreshVersion) report(error); }
      finally { if (version === refreshVersion) refreshing = false; }
    }
    function chooseSession(id) {
      sessionId = id;
      if (id) sessionStorage.setItem(activeSessionKey, id);
      else sessionStorage.removeItem(activeSessionKey);
      model.value = '';
      updateAI();
      screen = 'chat';
      expanded = undefined;
      repaint(true);
      void refresh(true);
    }
    function repaint(force = false) {
      for (const [mode, tab] of nav) tab.setAttribute('aria-pressed', String(mode === screen));
      composer.hidden = sessionBar.hidden = screen !== 'chat';
      content.hidden = screen === 'refine';
      refinePanel.hidden = screen !== 'refine';
      nav.get('refine').textContent = refine.dirty() ? ui('精修 •', 'Edit •') : ui('精修', 'Edit');
      projectLabel.textContent = projectName(data?.current);
      projectLabel.title = projectLabel.textContent;
      const digest = JSON.stringify([screen, sessionId, browseProject, data, context.composition, context.native]);
      if (!force && digest === snapshotKey) return;
      snapshotKey = digest;
      const scroll = content.scrollTop;
      const nearEnd = scroll + content.clientHeight >= content.scrollHeight - 36;
      content.replaceChildren();
      if (screen === 'chat') renderChat();
      if (screen === 'history') renderHistory();
      if (screen === 'tasks') renderTasks();
      content.scrollTop = screen === 'chat' && nearEnd ? content.scrollHeight : scroll;
    }
    function renderChat() {
      const item = currentSession();
      subject.textContent = item?.title ?? (sessionId ? ui('当前会话', 'Current session') : ui('新会话', 'New session'));
      subject.title = subject.textContent;
      updateModelDisplay(item);
      if (!item) {
        content.append(node('p', sessionId ? ui('正在加载会话…', 'Loading session…') : ui('暂无对话', 'No messages yet'), 'muted empty'));
        if (sessionId) content.append(progress(ui('正在加载会话', 'Loading session')));
      }
      else for (const turn of item.turns) content.append(renderTurn(turn, data.current));
    }
    function currentSession() {
      return loadedHistoryProject === data?.current ? data?.history.find(session => session.id === sessionId) : undefined;
    }
    function updateModelDisplay(item) {
      const resolved = sessionModel(item);
      const current = formatModel(resolved);
      const fallback = formatModel(defaultModel);
      model.options[0].text = current || (sessionId ? ui('沿用会话模型 · 待确认', 'Session model · pending') : fallback || ui('跟随 Pi 默认模型', 'Pi default'));
      const value = current ? ui(`当前模型 · ${current}`, `Model · ${current}`) : sessionId ? ui('当前模型 · 待确认', 'Current model · pending') : fallback ? ui(`Pi 默认 · ${fallback}`, `Pi default · ${fallback}`) : ui('Pi 默认 · 待检测', 'Pi default · unchecked');
      const next = model.value && model.selectedOptions[0]?.text;
      modelText.textContent = value;
      modelText.title = value;
      nextModel.hidden = !next || next === (current || fallback);
      nextModel.textContent = nextModel.hidden ? '' : ui(`下条消息 · ${next}`, `Next · ${next}`);
      nextModel.title = nextModel.textContent;
      model.title = model.selectedOptions[0]?.text ?? '';
    }
    model.onchange = () => {
      updateAI();
      if (screen === 'chat') updateModelDisplay(currentSession());
    }
    function renderHistory() {
      const picker = node('select');
      picker.setAttribute('aria-label', ui('历史项目', 'Project history'));
      picker.add(new Option(ui('当前项目', 'Current project'), ''));
      picker.add(new Option(ui('所有项目', 'All projects'), 'all'));
      for (const project of data?.projects ?? []) {
        if (project.id === data.current) continue;
        const option = new Option(project.name, project.id);
        option.title = project.root;
        picker.add(option);
      }
      picker.value = browseProject ?? '';
      picker.onchange = () => { browseProject = picker.value || undefined; expanded = undefined; repaint(true); void refresh(true); };
      const search = node('input');
      search.type = 'search';
      search.setAttribute('aria-label', ui('搜索项目会话', 'Search project sessions'));
      search.placeholder = ui('搜索会话或修改要求', 'Search sessions or requests');
      search.value = historyQuery;
      const list = node('div');
      search.oninput = () => { historyQuery = search.value; renderHistoryList(list); };
      content.append(picker, search, list);
      renderHistoryList(list);
    }
    function renderHistoryList(list) {
      list.replaceChildren();
      const selectedProject = browseProject || data?.current;
      if (!selectedProject || loadedHistoryProject !== selectedProject) {
        list.append(node('p', ui('正在加载会话…', 'Loading session…'), 'muted'), progress(ui('正在加载会话', 'Loading session')));
        return;
      }
      const query = historyQuery.trim().toLocaleLowerCase();
      const items = (data?.history ?? []).filter(session => [session.title, projectName(session.projectId), ...session.turns.map(turn => turn.instruction)].some(text => text.toLocaleLowerCase().includes(query)));
      if (!items.length) list.append(node('p', query ? ui('没有匹配的会话。', 'No matching sessions.') : ui('这个项目还没有会话。', 'No sessions in this project yet.'), 'muted'));
      for (const session of items.toSorted((a, b) => b.updatedAt - a.updatedAt)) {
        const project = session.projectId || selectedProject;
        const card = node('article', '', 'card');
        const last = session.turns.at(-1);
        const open = button(session.title, () => { expanded = expanded === session.id ? undefined : session.id; repaint(true); }, 'session');
        open.setAttribute('aria-expanded', String(expanded === session.id));
        const stamp = new Date(session.updatedAt).toLocaleString();
        card.append(open, node('div', [selectedProject === 'all' && projectName(project), last?.context?.composition, stamp, statuses(last?.status ?? '')].filter(Boolean).join(' · '), 'muted'));
        if (expanded === session.id) {
          for (const turn of session.turns) card.append(renderTurn(turn, project));
          card.append(project === data.current ? button(ui('继续会话', 'Resume'), () => chooseSession(session.id), 'primary') : button(ui('打开原项目继续', 'Open original project'), () => openProject(project, last?.context?.composition, session.id), 'primary'));
        }
        list.append(card);
      }
    }
    function renderTasks() {
      const tasks = data?.tasks ?? [];
      if (!tasks.length) content.append(node('p', ui('目前没有运行或排队的任务。', 'No active or queued tasks.'), 'muted'));
      for (const item of tasks) {
        const card = node('article', '', 'card');
        card.append(node('strong', item.name), node('p', item.instruction), node('div', [statuses(item.status), item.activity].filter(Boolean).join(' · '), 'muted'),
          progress(statuses(item.status)), button(ui('停止', 'Stop'), () => action(async () => { await request('/cancel', {project: item.project, job: item.id}); await refresh(); }), 'quiet'));
        content.append(card);
      }
    }
    function openProject(project, composition, session) {
      if (pending) return;
      const tab = window.open('about:blank', '_blank');
      if (!tab) { report(ui('浏览器阻止了新窗口，请允许 Studio 打开弹窗。', 'Allow pop-ups for Studio and try again.')); return; }
      return action(async () => {
        try {
          tab.opener = null;
          const result = await request('/open', {project, composition, session});
          tab.location.replace(result.url);
        } catch (error) { tab.close(); throw error; }
      });
    }
    function renderTurn(turn, project) {
      const card = node('article', '', 'turn');
      const point = [turn.context?.composition, turn.context?.target?.name, Number.isInteger(turn.context?.frame) && ui(`第 ${turn.context.frame} 帧`, `Frame ${turn.context.frame}`)].filter(Boolean).join(' · ');
      const meta = node('div', '', 'turn-meta');
      const badge = node('span', statuses(turn.status), 'badge');
      badge.dataset.state = turn.status;
      const detail = [point, formatModel(turnModel(turn)), turn.activity].filter(Boolean).join(' · ');
      const summary = node('span', detail, 'muted');
      summary.title = detail;
      meta.append(badge, summary);
      card.append(node('div', turn.instruction, 'prompt'), meta);
      if (active.includes(turn.status)) card.append(progress(statuses(turn.status)));
      if (turn.answer) card.append(node('div', turn.answer, 'answer'));
      if (turn.error) card.append(node('div', turn.error, 'error'));
      const actions = node('div', '', 'row');
      if (turn.files?.length) actions.append(button(ui(`查看改动（${turn.files.length}）`, `Changes (${turn.files.length})`), () => action(async () => {
        showProposal(await request('/proposal', {project, job: turn.id}));
      }), 'quiet'));
      if (turn.status === 'review' && project === data.current) actions.append(button(ui('应用到项目', 'Apply to project'), () => apply(turn.id, false), 'primary'));
      if (turn.status === 'applied' && project === data.current) actions.append(button(ui('撤销这次修改', 'Undo this change'), () => apply(turn.id, true), 'quiet'));
      if (active.includes(turn.status)) actions.append(button(ui('停止', 'Stop'), () => action(async () => { await request('/cancel', {project, job: turn.id}); await refresh(); }), 'quiet'));
      if (Number.isInteger(turn.context?.frame) && project === data.current && turn.context.composition === context.composition && context.native) {
        actions.append(button(ui('跳到该帧', 'Go to frame'), () => action(async () => { await studio.seek(turn.context.frame); }), 'quiet'));
      }
      card.append(actions);
      return card;
    }
    function showProposal(changes) {
      const dialog = node('dialog');
      dialog.append(button(ui('关闭改动预览', 'Close diff'), () => dialog.close(), 'quiet'));
      for (const change of changes) {
        const details = node('details');
        details.open = true;
        const before = change.before ?? '';
        const after = change.after ?? '';
        const oldLines = before.split('\n'), newLines = after.split('\n');
        let first = 0, last = 0;
        while (first < Math.min(oldLines.length, newLines.length) && oldLines[first] === newLines[first]) first++;
        while (last < Math.min(oldLines.length, newLines.length) - first && oldLines.at(-1 - last) === newLines.at(-1 - last)) last++;
        details.append(node('summary', change.name), node('pre', oldLines.slice(Math.max(0, first - 2), oldLines.length - Math.max(0, last - 2)).join('\n'), 'removed'),
          node('pre', newLines.slice(Math.max(0, first - 2), newLines.length - Math.max(0, last - 2)).join('\n'), 'added'));
        dialog.append(details);
      }
      shadow.append(dialog);
      dialog.addEventListener('close', () => dialog.remove(), {once: true});
      dialog.showModal();
    }
    function apply(job, reverse) {
      return action(async () => {
        await request('/apply', {job, reverse});
        await refresh(true);
      });
    }
    composer.onsubmit = event => {
      event.preventDefault();
      if (send.disabled||!text.value.trim()) return;
      void action(async () => {
        const instruction = text.value;
        const desired = model.value;
        const selected = await studio.context();
        const result = await request('/submit', {sessionId, instruction, context: {...selected, scope: scope.value}, model: models.find(item => modelKey(item) === desired)});
        if (text.value === instruction) text.value = '';
        chooseSession(result.sessionId);
      });
    };
    for (const event of ['keydown', 'keyup']) host.addEventListener(event, e => e.stopPropagation());
    setInterval(async () => {
      if (shell.hidden || document.hidden) { refine.clearStalePreview(); return; }
      const previousComposition = context.composition;
      context = await studio.context();
      if (context.composition !== previousComposition) repaint();
      target.textContent = [context.composition, context.target?.name ?? context.target?.id, Number.isInteger(context.frame) && ui(`第 ${context.frame} 帧`, `Frame ${context.frame}`)].filter(Boolean).join(' · ') || ui('未选中合成', 'No composition selected');
      target.title = target.textContent;
      nav.get('refine').textContent = refine.dirty() ? ui('精修 •', 'Edit •') : ui('精修', 'Edit');
      refine.paint();
    }, 350);
    setInterval(() => { if (!shell.hidden && !document.hidden) void refresh(); }, 900);
    if (sessionId) toggle.click();
    if (token) refine.init();
    repaint(true);
  }
}
