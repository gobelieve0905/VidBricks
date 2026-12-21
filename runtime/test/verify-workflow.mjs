// Keep the two desktop jobs on the same offline checks. Never discover a provider.
import './offline-environment.mjs';
import {execFileSync,spawnSync} from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';

delete process.env.VIDBRICKS_AGENT;
delete process.env.VIDBRICKS_PI;
process.env.VIDBRICKS_SYSTEM_PI='off';
process.env.npm_config_offline='true';
function run(name,...args){
  console.log('验收',name,...args);
  execFileSync(process.execPath,[path.join(import.meta.dirname,'verify-'+name+'.mjs'),...args],{stdio:'inherit'});
}
run('tsx-agent');
if(process.platform!=='win32'&&spawnSync('ffmpeg',['-version']).error?.code==='ENOENT'){
  const warning='跳过 verify-agent-media 和 verify-media-effects，当前环境缺少 ffmpeg';
  console.warn('::warning::'+warning);
  if(process.env.GITHUB_STEP_SUMMARY)fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY,warning+'\n');
}else {
  run('agent-media');
  run('media-effects');
}
run('studio-agent');
run('window-precision');
run('ai-sessions');
run('versions');
run('versions','--fail-index');
run('notes');
run('canvas-zoom');
run('detail-edit');
run('rule-hub');
run('assistant-panel');
run('production-offline','--preflight');
