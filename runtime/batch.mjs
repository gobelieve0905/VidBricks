import {checkDeliveryJob} from './src/delivery-check.mjs';
import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {saveJson} from '../src/files.mjs';
import {deliver,withDeliverySession} from './delivery.mjs';
import {historyRows,historySnapshot,holdVersions} from './version-export.mjs';
import {exportRate} from './src/export-rate.mjs';
import {editionSnapshot} from './host.mjs';
import {editionKey} from './src/editions.mjs';
import {planRows,filename} from './src/matrix.mjs';
import {localFolder,readLocal} from './trial.mjs';

const date=()=>new Date().toISOString();
function outputs(directory,create=false) {
  const root=path.join(directory,'exports');
  if(create&&!fs.existsSync(root))fs.mkdirSync(root);
  if(!fs.lstatSync(root,{throwIfNoEntry:false})?.isDirectory())throw Error('导出目录无效，不能使用符号链接');
  return root;
}
function publishPath(root,folder) {
  if(!/^VidBricks-\d+-[a-zA-Z\d]{6}$/.test(folder))throw Error('批次目录无效');
  const dir=path.join(outputs(root),folder);
  if(!fs.lstatSync(dir,{throwIfNoEntry:false})?.isDirectory())throw Error('批次目录不可用');
  return dir;
}
function nameAvailable(dir,file) {
  const original=filename(path.basename(file,'.mp4'));
  for(let index=1;index<=9999;index++) {
    const value=filename(original,index===1?'':'-'+index)+'.mp4';
    if(!fs.existsSync(path.join(dir,value)))return value;
  }
  throw Error('同名文件过多');
}
const busyPhases=['running','paused','cancelling'];
const pending=['running','queued'];
export function progress(record) {
  const jobs=record.jobs;
  const done=jobs.filter(j=>j.status==='done').length;
  const failed=jobs.filter(j=>j.status==='failed').length;
  const cancelled=jobs.filter(j=>j.status==='cancelled').length;
  const part=jobs.find(j=>j.status==='running')?.percent??0;
  const percent=Math.floor(((done+failed+cancelled)*100+part)/Math.max(1,jobs.length));
  return {total:jobs.length,done,failed,cancelled,percent};
}

// A queue belongs to the project service, not to a tab or a request. Stopping
// a progress poll or changing the editable project never mutates active inputs.
export class BatchQueue {
  constructor(directory,render=deliver,resources) {
    this.resources=resources;
    this.directory=directory;this.render=render;
    this.index=path.join(localFolder(directory,'production'),'recent.json');
    try {
      const recent=readLocal(this.index);
      if(recent) {
        const dir=publishPath(directory,recent.folder);
        const saved=readLocal(path.join(dir,'manifest.json'));
        exportRate(saved?.fps);
        if(saved?.schema===1&&saved.folder===recent.folder&&typeof saved.token==='string'&&
          Array.isArray(saved.jobs)&&saved.jobs.length<=5000&&new Set(saved.jobs.map(j=>j.key)).size===saved.jobs.length&&
          saved.jobs.every(j=>j.params&&typeof j.file==='string'&&j.file===filename(path.basename(j.file,'.mp4'))+'.mp4'&&
            (j.point?typeof j.point==='string'&&j.key==='history:'+j.point:j.key===editionKey(j.choice))&&['running','queued','failed','done','cancelled'].includes(j.status))) {
          saved.manifest=path.join(dir,'manifest.json');
          for(const job of saved.jobs)if(job.destination)job.destination=path.join(dir,job.file);
          this.record=saved;
          if(busyPhases.includes(saved.status)) {
            this.record.status='interrupted';
            for(const job of saved.jobs)if(pending.includes(job.status))Object.assign(job,{status:'failed',error:'上次导出中断，可单独重试'});
          }
        }
      }
    } catch{/* A moved export folder or incomplete index must not block a new batch. */}
  }
  get busy(){return Boolean(this.worker);}
  status() {
    if(!this.record)return null;
    const {record}=this;
    return {...record,...progress(record),jobs:record.jobs.map(job=>({...job}))};
  }
  persist() {
    const dir=publishPath(this.directory,this.record.folder);
    const file=path.join(dir,'manifest.json');
    this.record.manifest=file;this.record.updated=date();
    saveJson(file,this.status());
  }
  start(state,{id,choices,template,points,fps}) {
    if(this.busy)throw Error('当前批次仍在导出');
    const base=state.snapshots.get(id);
    exportRate(fps);
    if(points!==undefined&&choices!==undefined)throw Error('不能混合提交历史版本和组合');
    if(!base||(!choices?.length&&points===undefined))throw Error('请先保存并选择待导出组合');
    const rows=points===undefined?planRows(base.job,id,choices,template):historyRows(this.directory,id,points);
    const dir=fs.mkdtempSync(path.join(outputs(this.directory,true),'VidBricks-'+Date.now()+'-'));
    const folder=path.basename(dir);
    this.record={schema:1,token:randomUUID(),id,folder,created:date(),status:'running',template,fps,
      jobs:rows.map(row=>({...row,status:'queued',percent:0,attempts:0}))};
    this.launch(state);
    saveJson(this.index,{folder});
    return this.status();
  }
  command(action,token,state,keys) {
    const r=this.record;
    if(!r||token!==r.token)throw Error('批次已变化，请重新读取');
    if(action==='retry') {
      if(this.busy)throw Error('请等待当前导出结束');
      const targets=r.jobs.filter(job=>['failed','cancelled'].includes(job.status)&&(!keys||keys.includes(job.key)));
      if(!targets.length)throw Error('请选择失败或取消的任务');
      publishPath(this.directory,r.folder);
      if(!state.snapshots.has(r.id))throw Error('当前合成已不存在');
      delete r.error;
      for(const job of targets)Object.assign(job,{status:'queued',percent:0,error:undefined,stage:undefined,
        started:undefined,finished:undefined,bytes:undefined,destination:undefined});
      r.status='running';this.launch(state);
    } else if(action==='pause'&&r.status==='running') {
      r.status='paused';
    } else if(action==='resume'&&r.status==='paused') {
      r.status='running';this.wake?.();
    } else if(action==='cancel'&&this.busy) {
      r.status='cancelling';this.abort.abort();this.wake?.();
    } else throw Error('当前状态不支持此操作');
    this.persist();
    return this.status();
  }
  launch(state) {
    const {id,jobs,folder}=this.record;
    const base=state.snapshots.get(id);
    if(!base)throw Error('当前合成已不存在');
    const dir=publishPath(this.directory,folder);
    const captured=new Map(),shared={...base,assets:new Map(base.assets)};
    const queued=jobs.filter(j=>j.status==='queued');
    const held=holdVersions(this.directory,queued.filter(j=>j.point).map(j=>j.point));
    // Retain one copy of each referenced asset for the batch. Capture errors
    // are per item and never prevent independent combinations from running.
    for(const job of queued) {
      job.attempts++;
      job.version=job.point??state.version;
      job.revision=job.point?undefined:base.job.revision;
      try {
        if(job.point){
          if(!held.ids.has(job.point))throw Error('版本已不存在');
        }else{
          const fresh=planRows(base.job,id,[job.choice])[0];
          job.params={...fresh.params,seq:job.params.seq};
          const snapshot=editionSnapshot(this.directory,shared,job.choice);
          checkDeliveryJob(snapshot.job);
          for(const [url,item] of snapshot.assets)shared.assets.set(url,item);
          captured.set(job.key,{...snapshot,job:{...snapshot.job,mode:'export'}});
        }
        job.file=nameAvailable(dir,job.file);
        job.destination=path.join(dir,job.file);
      } catch(error){job.status='failed';job.error=error.message;}
    }
    this.abort=new AbortController();
    const {release}=held;
    try{this.persist();}catch(error){release();throw error;}
    const run=session=>this.run(captured,session);
    this.worker=(this.render===deliver&&queued.length>1?withDeliverySession(run,this.resources):run()).catch(error=>{
      this.record.status='interrupted';
      for(const job of jobs)if(pending.includes(job.status))Object.assign(job,{status:'failed',error:error.message});
      this.record.error=error.message;
      try {this.persist();} catch{/* The in-memory report remains available if the disk is full. */}
    }).finally(()=>{this.worker=null;this.wake=undefined;release();});
  }
  async checkpoint() {
    while(this.record.status==='paused')await new Promise(resolve=>this.wake=resolve);
    this.abort.signal.throwIfAborted();
  }
  async run(captured,session) {
    const r=this.record,signal=this.abort.signal;
    for(const job of r.jobs) {
      if(job.status!=='queued')continue;
      try {
        await this.checkpoint();
        job.status='running';job.stage='prepare';job.started=date();this.persist();
        const progress=async(stage,n,total)=>{
          job.stage=stage;
          if(total)job.percent=Math.max(0,Math.min(99,Math.round(100*n/total)));
          await this.checkpoint();
        };
        let snapshot=captured.get(job.key);
        if(job.point){
          snapshot=await historySnapshot(this.directory,r.id,job.point);
          job.revision=snapshot.job.revision;
          checkDeliveryJob(snapshot.job);
          await this.checkpoint();
        }
        const {width,height,fps}=snapshot.job.scene;
        Object.assign(job.params,{width,height,fps:r.fps??fps});
        await this.render(snapshot,job.destination,{signal,onProgress:progress,fps:r.fps,session,resources:this.resources??session?.resources});
        job.status='done';job.percent=100;job.bytes=fs.statSync(job.destination).size;
      } catch(error) {
        job.status=signal.aborted?'cancelled':'failed';
        job.error=signal.aborted?'用户取消':error.message;
      }
      job.finished=date();captured.delete(job.key);this.persist();
    }
    r.status=signal.aborted?'cancelled':'complete';this.persist();
  }
  async close() {
    if(this.busy) {this.abort.abort();this.record.status='cancelling';this.wake?.();await this.worker;}
  }
}
