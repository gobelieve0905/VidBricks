// Shared by local checks and desktop CI. Exercise the real compiler, app and
// renderer, but never use a developer's account or default model executable.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {run} from 'node:test';

process.chdir(path.resolve(import.meta.dirname,'..'));
const home=fs.mkdtempSync(path.join(os.tmpdir(),'vb-freedom-'));
try{
  // Keep temporary projects and browser sessions inside this run. A separate
  // test process should never discover or clear a sibling run's fixtures.
  Object.assign(process.env,{TMPDIR:home,TEMP:home,TMP:home});
  const offline=path.join(home,'offline.mjs');
  fs.writeFileSync(offline,`import fs from 'node:fs';
if(process.argv.includes('--version'))console.log('1.10.0');
else {fs.writeFileSync(import.meta.filename+'.invoked','');throw Error('创作回归必须显式提供本地替身');}`);
  delete process.env.VIDBRICKS_AGENT;
  Object.assign(process.env,{VIDBRICKS_HOME:home,VIDBRICKS_PI:offline,VIDBRICKS_SYSTEM_PI:'off',npm_config_offline:'true'});
  if(!process.argv.includes('--integration')){
    const files=[
      'test/agent-design-interactions.test.mjs','runtime/test/editor-jobs.test.mjs','test/agent-frame-efficiency.test.mjs','test/runtime-handoff.test.mjs',
      'test/native-agents.test.mjs','test/author-js.test.mjs','test/author-parity.test.mjs','test/author-experiments.test.mjs','test/author-media-context.test.mjs',
      'runtime/test/requirement-evidence.test.mjs','runtime/test/selection-author.test.mjs','runtime/test/chat-intent.test.mjs',
      'test/scene-compute.test.mjs','test/agent-reply-images.test.mjs',
      'runtime/test/production-session.test.mjs','runtime/test/production-resources.test.mjs',
      'runtime/test/pi-history.test.mjs','runtime/test/pi-branch.test.mjs',
      'test/skill.test.mjs','test/layers.test.mjs','test/transform.test.mjs','test/context-budget.test.mjs',
      'test/animation.test.mjs','test/app-hub.test.mjs','test/external-layers.test.mjs','scripts/render/render.test.mjs',
      ...['creative-freedom','creative-quality','creative-reliability','creation-baseline','creation-fidelity','creation-cost','creation-advanced','creation-scale',
        'creation-entries','creation-knowledge','creation-context','creation-intent','creation-verification',
        'creation-capabilities','creation-workspace','creation-compositing','creation-repair','creation-delivery',
        'agent-generation','agent-bindings','control-audit','contract','guard','linked-tracks','manual-edits',
        'audio','sound','edit-targets','detail-edit','prompt-data','canvas','generated-art','object-tracks','editor-gestures'].map(name=>'runtime/test/'+name+'.test.mjs')
    ];
    // Pin the core files above, and include new offline creation cases automatically.
    for(const name of fs.readdirSync('runtime/test').sort()){
      const file='runtime/test/'+name;
      if(/^creati(?:on|ve)-.*\.test\.mjs$/.test(name)&&!files.includes(file))files.push(file);
    }
    const missing=new Set(files.map(file=>path.resolve(file)));
    let summary;
    const concurrency=Number(process.env.VIDBRICKS_TEST_CONCURRENCY??(process.env.CI?3:1));
    if(!Number.isSafeInteger(concurrency)||concurrency<1)throw Error('无效的离线并发数');
    for await(const {type,data} of run({files,concurrency})){
      if(type==='test:pass'&&!data.skip&&!data.todo&&data.file&&data.name!==path.relative(process.cwd(),data.file))
        missing.delete(path.resolve(data.file));
      if(type==='test:fail'||data.skip||data.todo)console.error(data.file,data.name,data.details?.error??data.skip??data.todo);
      if((type==='test:pass'||type==='test:fail')&&data.details?.duration_ms>=20_000)
        console.log('耗时较长',Math.round(data.details.duration_ms)+' ms',path.relative(process.cwd(),data.file??''),data.name);
      if(type==='test:stderr')process.stderr.write(data.message);
      if(type==='test:summary'){
        if(data.file&&data.counts?.tests>0&&data.counts.passed===data.counts.tests&&
          (data.counts.failed??0)===0&&(data.counts.skipped??0)===0&&(data.counts.todo??0)===0)
          missing.delete(path.resolve(data.file));
        if(data.file)console.log(path.relative(process.cwd(),data.file),data.counts.passed+'/'+data.counts.tests);
        else summary=data;
      }
    }
    if(missing.size)throw Error('以下文件未运行有效用例 '+[...missing].join(', '));
    console.log('创作回归',summary?.counts);
    if(!summary?.success||!summary.counts.tests||summary.counts.skipped||summary.counts.todo)
      throw Error('创作回归存在未执行或未通过的测试');
  }
  for(const check of [
    'verify-agent-followup','verify-agent-input','verify-chat-images','verify-reply-images','verify-native-chat',
    'verify-chat-sidebar','verify-design-review','verify-native-agents','verify-edit-handoff','verify-notes',
    'verify-library-preview','verify-object-tracks','verify-creation-protection','verify-creation-overwrite',
    'verify-tsx-agent','benchmark-creation',
  ]){
    console.log('▶ '+check);
    execFileSync(process.execPath,['runtime/test/'+check+'.mjs'],{stdio:'inherit'});
  }
  if(fs.existsSync(offline+'.invoked'))throw Error('检测到未指定本地替身的模型调用');
}finally{
  fs.rmSync(home,{recursive:true,force:true,maxRetries:3});
}
