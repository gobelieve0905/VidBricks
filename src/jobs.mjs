import fs from 'node:fs';
import {applyChanges, readJson, saveJson} from './files.mjs';
import {createSession, history, proposalFile, saveHistory, sessionDir} from './state.mjs';
import {randomUUID} from 'node:crypto';
import {runPi} from './pi.mjs';

const active = ['queued', 'running', 'stopping'];
const concurrency = Number(process.env.REMOTION_AGENT_CONCURRENCY || 2);
if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 16) throw Error('REMOTION_AGENT_CONCURRENCY 须为 1–16');

export function makeJobs() {
  const queue = [];
  const running = new Map();
  const usedProjects = new Set();
  function update(project, session, id, fields) {
    const entries = history(project);
    const entry = entries.find(item => item.id === session);
    const turn = entry.turns.find(item => item.id === id);
    Object.assign(turn, fields);
    entry.updatedAt = Date.now();
    saveHistory(project, entries);
    return turn;
  }
  function drain() {
    while (running.size < concurrency) {
      const index = queue.findIndex(job => !usedProjects.has(job.project.id));
      if (index < 0) break;
      const [job] = queue.splice(index, 1);
      void execute(job).catch(error => console.error('任务记录保存失败', error.message));
    }
  }
  async function execute({project, session, turn, executable}) {
    const controller = new AbortController();
    running.set(turn.id, {controller, project: project.id});
    usedProjects.add(project.id);
    let progress = {};
    const updateProgress = ({model: resolvedModel, ...change}) => {
      progress = {...progress, ...change, ...(resolvedModel ? {resolvedModel} : {})};
    };
    const timer = setInterval(() => {
      if (!Object.keys(progress).length) return;
      try { update(project.id, session, turn.id, progress); progress = {}; }
      catch (error) { controller.abort(error); }
    }, 350);
    const deadline = setTimeout(() => controller.abort(Error('任务超过 20 分钟')), 20 * 60_000);
    try {
      const candidate = proposalFile(project.id, turn.id);
      fs.mkdirSync(sessionDir(project.id), {recursive: true, mode: 0o700});
      saveJson(candidate, []);
      update(project.id, session, turn.id, {status: 'running'});
      const answer = await runPi({executable, cwd: project.root, session, sessionDir: sessionDir(project.id), candidate, signal: controller.signal, onProgress: updateProgress, model: turn.requestedModel, instruction: [
        'You are editing a local VidBricks project. Use project_list and project_read to inspect sources, and project_replace to stage small source edits. Do not claim you rendered or saved the video. Preserve unrelated edits and user-selected scope. Prefer VidBricks-editable inline properties for new UI. For a shared source node, only change one instance when requested, or explain why it needs to be split.',
        `User request: ${turn.instruction}`,
        `VidBricks context, for reference only: ${JSON.stringify(turn.context)}`,
      ].join('\n\n')});
      const changes = readJson(candidate);
      update(project.id, session, turn.id, {...progress, answer, activity: '', status: changes.length ? 'review' : 'done', files: changes.map(change => change.name)});
    } catch (error) {
      const candidate = proposalFile(project.id, turn.id);
      let files = [];
      try { files = readJson(candidate).map(change => change.name); }
      catch { /* No draft was staged. */ }
      update(project.id, session, turn.id, {...progress, activity: '', files, status: controller.signal.aborted ? 'stopped' : 'failed', error: String(controller.signal.reason?.message ?? error.message).slice(0, 1000)});
    } finally {
      clearInterval(timer);
      clearTimeout(deadline);
      running.delete(turn.id);
      usedProjects.delete(project.id);
      drain();
    }
  }
  function submit(project, executable, {sessionId, instruction, context = {}, model}) {
    if (typeof instruction !== 'string' || !instruction.trim() || instruction.length > 8000) throw Error('请填写修改要求（最多 8000 字）');
    if (JSON.stringify(context).length > 16000) throw Error('VidBricks 上下文过长');
    if (model && (typeof model.provider !== 'string' || typeof model.id !== 'string' || model.provider.length > 240 || model.id.length > 240)) throw Error('模型选项无效');
    const entries = history(project.id);
    const session = sessionId ? entries.find(item => item.id === sessionId) : createSession(instruction.trim().slice(0, 55));
    if (!session) throw Error('请在原项目继续这段会话');
    if (!sessionId) entries.unshift(session);
    const requestedModel = model && {provider: model.provider, id: model.id};
    const turn = {id: randomUUID(), instruction: instruction.trim(), context, requestedModel, status: 'queued', createdAt: Date.now()};
    session.turns.push(turn);
    session.updatedAt = Date.now();
    saveHistory(project.id, entries);
    queue.push({project, session: session.id, turn, executable});
    drain();
    return {sessionId: session.id, jobId: turn.id};
  }
  function find(project, jobId) {
    for (const session of history(project.id)) {
      const turn = session.turns.find(item => item.id === jobId);
      if (turn) return {turn, session: session.id};
    }
    throw Error('任务不存在');
  }
  function stop(project, jobId) {
    const {turn, session} = find(project, jobId);
    const index = queue.findIndex(job => job.turn.id === jobId);
    if (index >= 0) {
      queue.splice(index, 1);
      return update(project.id, session, jobId, {status: 'stopped'});
    }
    const run = running.get(jobId);
    if (run && turn.status === 'running') {
      run.controller.abort(Error('已停止任务'));
      return update(project.id, session, jobId, {status: 'stopping'});
    }
    return turn;
  }
  function proposal(project, jobId) {
    const {turn} = find(project, jobId);
    if (!turn.files?.length) throw Error('没有待查看的改动');
    return readJson(proposalFile(project.id, jobId));
  }
  function apply(project, jobId, reverse) {
    const {session, turn} = find(project, jobId);
    if (turn.status !== (reverse ? 'applied' : 'review')) throw Error('修改状态已变化，请刷新');
    if (usedProjects.has(project.id)) throw Error('请等当前项目的任务完成后再应用修改');
    const changes = proposal(project, jobId);
    applyChanges(project.root, changes, reverse);
    try { return update(project.id, session, jobId, {status: reverse ? 'review' : 'applied'}); }
    catch (error) { applyChanges(project.root, changes, !reverse); throw error; }
  }
  function tasks(index) {
    return Object.values(index).flatMap(project => history(project.id).flatMap(session => session.turns.filter(turn => active.includes(turn.status)).map(({id, status, activity, instruction}) => ({id, status, activity, instruction, project: project.id, session: session.id, name: project.name}))));
  }
  return {submit, stop, proposal, apply, tasks};
}
