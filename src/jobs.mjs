import {saveJson} from './files.mjs';
import {createSession, history, proposalFile, saveHistory} from './state.mjs';
import {randomUUID} from 'node:crypto';
import {projectTask,projectComposition,stageProjectDraft,commitProjectDraft,readProposal} from './agent-project.mjs';
import {interactions} from './agent-interactions.mjs';
import {resolveAgent} from './agents.mjs';
import {binding,bindingPath} from './agent-sessions.mjs';

const active = ['queued', 'running', 'stopping'];
const concurrency = Number(process.env.VIDBRICKS_CONCURRENCY || 2);
if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 16) throw Error('VIDBRICKS_CONCURRENCY 须为 1–16');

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
  async function execute({project, session, turn, executable, owner}) {
    const controller = new AbortController();
    const prompts=owner&&interactions(controller.signal);
    running.set(turn.id, {controller, project: project.id,owner,prompts});
    usedProjects.add(project.id);
    let progress = {};
    const updateProgress = ({model,nativeModel,tool,phase}) => {
      if(model)progress.resolvedModel=nativeModel??{id:model};
      progress.activity=tool??phase;
    };
    const timer = setInterval(() => {
      if (!Object.keys(progress).length) return;
      try { update(project.id, session, turn.id, progress); progress = {}; }
      catch (error) { controller.abort(error); }
    }, 350);
    try {
      const candidate = proposalFile(project.id, turn.id);
      saveJson(candidate, []);
      update(project.id, session, turn.id, {status: 'running'});
      const {answer,session:nativeSession}=await projectTask({executable,cwd:project.root,projectId:project.id,chat:session,signal:controller.signal,
        agent:turn.agent,agentIdentity:turn.agentIdentity,model:turn.modelId,thinking:turn.thinking,
        confirm:prompts?.confirm,confirmDesign:prompts?.confirm,handoff:prompts?.handoff,
        nativeSession:turn.nativeSession,prompt:turn.instruction,report:updateProgress},candidate,turn.context);
      const {changes,sounds}=readProposal(candidate);
      update(project.id, session, turn.id, {...progress, answer, nativeSession, media:sounds?.map(s=>s.name), activity: '', status: changes.length ? 'review' : 'done', files: changes.map(change => change.name)});
    } catch (error) {
      const candidate = proposalFile(project.id, turn.id);
      let files = [];
      try { files = readProposal(candidate).changes.map(change => change.name); }
      catch { /* No draft was staged. */ }
      update(project.id, session, turn.id, {...progress, activity: '', files, status: controller.signal.aborted ? 'stopped' : 'failed', error: String(controller.signal.reason?.message ?? error.message).slice(0, 1000)});
    } finally {
      clearInterval(timer);
      prompts?.close();
      running.delete(turn.id);
      usedProjects.delete(project.id);
      drain();
    }
  }
  function submit(project, executable, {sessionId, instruction, context = {}, model, agent, agentIdentity, thinking, nativeSession},owner) {
    if (typeof instruction !== 'string' || !instruction.trim()) throw Error('请填写修改要求');
    if(!context||typeof context!=='object'||Array.isArray(context))throw Error('请提供有效的工程上下文');
    if(model!=null&&typeof model!=='string'&&(typeof model.provider!=='string'||typeof model.id!=='string'))throw Error('模型选项无效');
    const entries = history(project.id);
    const session = sessionId ? entries.find(item => item.id === sessionId) : createSession(instruction.trim().slice(0, 55));
    if (!session) throw Error('请在原项目继续这段会话');
    if (!sessionId) entries.unshift(session);
    const composition=projectComposition(project.root,context);
    if(sessionId&&!nativeSession&&agent!=='external'&&!binding(project.root,composition,session.id)&&
      session.turns.some(t=>t.nativeSession||t.agent==='external'))
      throw Error('此工程没有原生会话关联，请手动关联或新建对话');
    const selected=resolveAgent({cwd:project.root,agent,agentIdentity,executable,chat:session.id,composition});
    if(!owner&&selected.protocol==='external'&&!selected.launcherProtocol)throw Error('请在编辑器中使用外部会话交接');
    const modelId=typeof model==='string'?model:model&&(selected.protocol==='pi'?model.provider+'/'+model.id:model.id);
    const turn = {id: randomUUID(), instruction, context, agent:selected.id, agentIdentity:selected.identity, thinking, nativeSession, modelId, requestedModel:model, status: 'queued', createdAt: Date.now()};
    session.turns.push(turn);
    session.updatedAt = Date.now();
    saveHistory(project.id, entries);
    queue.push({project, session: session.id, turn, executable, owner});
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
    return readProposal(proposalFile(project.id, jobId)).changes;
  }
  function apply(project, jobId, reverse) {
    const {session, turn} = find(project, jobId);
    if (turn.status !== (reverse ? 'applied' : 'review')) throw Error('修改状态已变化，请刷新');
    if (usedProjects.has(project.id)) throw Error('请等当前项目的任务完成后再应用修改');
    return commitProjectDraft(project.root,proposalFile(project.id,jobId),reverse,
      ()=>update(project.id,session,jobId,{status:reverse?'review':'applied'}));
  }
  async function review(project,{base,draft,answer,agent,session:nativeSession,instruction,signal,composition,connection}){
    const session=createSession(instruction.trim().slice(0,55)),jobId=randomUUID();
    const file=proposalFile(project.id,jobId);
    await stageProjectDraft(project.root,file,base,draft,signal);
    const {changes,sounds}=readProposal(file);
    if(!changes.length)throw Error('没有工作稿改动');
    const files=changes.map(c=>c.name),media=sounds?.map(s=>s.name);
    session.turns.push({id:jobId,instruction,answer,createdAt:Date.now(),agent,nativeSession,status:'review',files,media});
    if(connection)saveJson(bindingPath(project.root,composition,session.id),connection);
    saveHistory(project.id,[session,...history(project.id)]);
    return {jobId,sessionId:session.id,files,media};
  }
  function tasks(index) {
    return Object.values(index).flatMap(project => history(project.id).flatMap(session => session.turns.filter(turn => active.includes(turn.status)).map(({id, status, activity, instruction}) => ({id, status, activity, instruction, project: project.id, session: session.id, name: project.name}))));
  }
  function questions(owner){
    const pending=[];
    for(const [job,run] of running)if(owner&&run.owner===owner){
      const question=run.prompts?.question();
      if(question)pending.push({job,question});
    }
    return pending;
  }
  function answer(owner,{job,request,value}){
    const run=running.get(job);
    if(!owner||run?.owner!==owner||!run.prompts?.answer(request,value))throw Error('确认请求已失效或不属于此窗口');
    return {answered:true};
  }
  function disconnect(owner){
    if(!owner)return;
    for(const item of queue.filter(job=>job.owner===owner))stop(item.project,item.turn.id);
    for(const run of running.values())if(run.owner===owner)run.controller.abort(Error('发起交互的窗口已断开'));
  }
  return {submit, review, stop, proposal, apply, tasks, questions, answer, disconnect};
}
