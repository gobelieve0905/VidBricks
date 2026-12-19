import fs from 'node:fs';
import assert from 'node:assert/strict';
import path from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {execFileSync} from 'node:child_process';
import {prepare} from '../host.mjs';
import {BatchQueue} from '../batch.mjs';
import {production,changeEdition,setVariable,projectView} from '../src/editions.mjs';
import {combinations,pattern} from '../src/matrix.mjs';
import {saveProject} from '../src/project.mjs';
import {hash} from '../../src/files.mjs';

const root=path.resolve(import.meta.dirname,'../..');
const out=fs.mkdtempSync(path.join(process.env.VIDBRICKS_QUEUE_QA??path.join(root,'qa/vidbricks-final'),'queue-'));
console.log(out);
const directory=path.join(out,'十二条广告');
fs.cpSync(process.argv[2],directory,{recursive:true,filter:f=>!['exports','node_modules','.vidbricks'].includes(path.basename(f))});
const base=await prepare({directory}),id=base.job.scene.id;
const master={manifest:base.job.manifest,values:base.job.values};
const data=production(master,id);
const choices=combinations({variant:data.variants.slice(0,2).map(v=>v.id),size:data.sizes.slice(0,3).map(v=>v.id),locale:data.locales.slice(0,2).map(v=>v.id)});
assert.equal(choices.length,12);
const focus=choices[4],subject=master.manifest.compositions[0].objects.find(o=>o.role==='product');
const active=projectView(master,id,focus);
const issue=setVariable(active,id,{field:'asset',ids:[subject.id]},'Media/待补商品.svg');
const broken=changeEdition(master,id,focus,active,issue);
const persist=(old,doc)=>saveProject(directory,old.registry,{...doc,revision:old.job.revision,expected:old.job.manifest});
persist(base,broken);
const getState=async()=>{
  const snapshot=await prepare({directory});
  return {version:hash(JSON.stringify(snapshot.job)),snapshots:new Map([[id,snapshot]])};
};
const queue=new BatchQueue(directory);
const report={};
const state=await getState();
const started=queue.start(state,{id,choices,template:pattern});
assert.equal(started.failed,1);
const failed=started.jobs.find(j=>j.status==='failed');report.missing=failed;
assert.match(failed.error,/待补商品/);assert.deepEqual(failed.choice,focus);
console.log('missing',failed.params,failed.error);
const until=Date.now()+90000;
while(!queue.status().jobs.some(j=>j.status==='running'&&j.percent>=2)) {
  if(!queue.busy||Date.now()>until)throw Error(JSON.stringify(queue.status().jobs[0]));
  await wait(100);
}
queue.command('pause',started.token);
await wait(400);
const paused=queue.status();await wait(800);assert.deepEqual(queue.status(),paused);
report.pause=paused.jobs[0].percent;
persist(state.snapshots.get(id),master);
queue.command('resume',started.token);
console.log('resume',report.pause);
let last=0;
while(queue.busy) {
  const record=queue.status();
  if(record.done!==last){last=record.done;console.log(record.done,record.failed,record.percent);}
  await wait(1000);
}
const first=queue.status();report.first=first;
fs.writeFileSync(path.join(out,'first.json'),JSON.stringify(first,null,2));
assert.equal(first.done,11);assert.equal(first.failed,1);
const same=record=>record.jobs.filter(j=>j.status==='done'&&j.key!==failed.key).map(j=>[j.destination,hash(fs.readFileSync(j.destination)),fs.statSync(j.destination).mtimeMs]);
const kept=same(first);
const next=new BatchQueue(directory);
next.command('retry',first.token,await getState(),[failed.key]);
await next.worker;
const final=next.status();
assert.equal(final.done,12);assert.deepEqual(same(final),kept);
assert.deepEqual(final.jobs.map(j=>j.attempts),choices.map(c=>c===focus?2:1));
report.identicalSuccesses=kept.length;report.manifest=final.manifest;
report.verified=final.jobs.map(j=>{
  const media=JSON.parse(execFileSync('ffprobe',['-v','error','-show_entries','stream=codec_name,width,height,duration,nb_frames','-of','json',j.destination]));
  const [video,audio]=media.streams;
  assert.equal(video.width,j.params.width);assert.equal(video.height,j.params.height);
  assert.equal(video.nb_frames,'450');assert.equal(video.codec_name,'h264');assert.equal(audio.codec_name,'aac');
  assert.equal(+video.duration,15);assert(Math.abs(+audio.duration-15)<.04);
  return {file:j.file,params:j.params,streams:media.streams};
});
fs.writeFileSync(path.join(out,'report.json'),JSON.stringify(report,null,2));
console.log(final.done,report.manifest);
