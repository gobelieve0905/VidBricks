import {test} from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import {BatchQueue} from '../batch.mjs';
import {readProjectManifest} from '../../src/content-project.mjs';
import {root} from '../build.mjs';

test('重开中断记录，忽略失效窗口请求，重试不覆盖文件或继承旧错误',async t=>{
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'批量 '));
  t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
  const manifest=readProjectManifest(root),id=manifest.compositions[0].id;
  const state={version:'one',snapshots:new Map([[id,{job:{manifest,scene:{id}},assets:new Map()}]])};
  const queue=new BatchQueue(directory,async()=>{throw Error('意外中断');});
  const first=queue.start(state,{id,choices:[{}],template:'广告'});
  await queue.worker;
  assert.equal(queue.status().failed,1);
  const unfinished={...first,status:'paused',error:'过期的错误'};
  fs.writeFileSync(first.manifest,JSON.stringify(unfinished));
  fs.writeFileSync(first.jobs[0].destination,'已交付');
  const next=new BatchQueue(directory,async(_,dest)=>fs.writeFileSync(dest,'新成片'));
  assert.equal(next.status().status,'interrupted');
  assert.throws(()=>next.command('retry','old',state));
  assert.throws(()=>next.command('retry',first.token,{snapshots:new Map()}));
  assert.equal(next.status().failed,1);
  next.command('retry',first.token,state);
  await next.worker;
  const last=next.status();
  assert.equal(last.error,undefined);
  assert.equal(last.done,1);
  assert.equal(last.jobs[0].attempts,2);
  assert.equal(fs.readFileSync(first.jobs[0].destination,'utf8'),'已交付');
  assert.equal(fs.readFileSync(last.jobs[0].destination,'utf8'),'新成片');
  fs.writeFileSync(next.index,'{');
  assert.equal(new BatchQueue(directory).status(),null);
});

import {captureVersion} from '../version-files.mjs';
import {usage} from '../version-usage.mjs';
import {prepare} from '../host.mjs';
import {fixture} from './creation-case.mjs';
import {addEdition} from '../src/editions.mjs';
import {exportTiming} from '../src/export-rate.mjs';

test('导出按时间采样原帧，保留原稿、末尾不足一帧的声音及小数帧率',()=>{
  const scene=Object.freeze({duration:31,fps:30});
  const down=exportTiming(scene,24),up=exportTiming(scene,60);
  assert.equal(down.count,25);
  assert.equal(down.frame(24),30);
  assert.deepEqual([0,1,2,3,61].map(up.frame),[0,0,1,1,30]);
  assert.equal(up.count,62);
  assert.equal(exportTiming(scene,23.976).count,25);
  assert.equal(exportTiming({duration:2997,fps:29.97},60).count,6000);
  assert.equal(exportTiming(scene).count,31);
  for(const rate of [0,-1,120.001,23.9765,Infinity,NaN,null,'60'])assert.throws(()=>exportTiming(scene,rate),/帧率/);
});

test('历史队列锁定待导出版本，重开后保留画幅、同名文件、独立重试和输出帧率',async t=>{
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'vb-history-jobs-'));
  t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
  const {doc,id}=fixture(directory,false);
  const size=addEdition(doc,id,'size','方形',{width:320,height:320,safe:5,rules:{}});
  const a=await captureVersion(directory,size.doc,{name:'A/B'});
  const b=await captureVersion(directory,size.doc,{name:'A/B',view:{id,choice:{size:size.item.id}}});
  const state={version:'current',snapshots:new Map([[id,await prepare({directory})]])};
  const output=[];
  function render({job},file,{fps}){
    output.push([job.scene.width,fps]);
    if(output.length===2)throw Error('模拟中断');
    fs.writeFileSync(file,'ok');
  }
  const queue=new BatchQueue(directory,render);
  assert.throws(()=>queue.start(state,{id,points:[a.id,a.id]}),/不同版本/);
  assert.throws(()=>queue.start(state,{id,points:[a.id],fps:0}),/帧率/);
  const started=queue.start(state,{id,points:[a.id,b.id],fps:29.97});
  assert.throws(()=>usage(directory,b.id),/使用/);
  await queue.worker;
  assert.equal(queue.status().failed,1,JSON.stringify(queue.status()));
  assert.doesNotThrow(()=>usage(directory,b.id));
  const reopened=new BatchQueue(directory,render);
  reopened.command('retry',started.token,state);
  await reopened.worker;
  assert.deepEqual(output,[[640,29.97],[320,29.97],[320,29.97]]);
  assert.deepEqual(reopened.status().jobs.map(j=>j.file),['001_A-B.mp4','002_A-B.mp4']);
  assert.equal(reopened.status().done,2);
});
