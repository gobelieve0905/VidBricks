// Keep the two desktop jobs on the same offline checks. Never discover a provider.
import './offline-environment.mjs';
import {execFileSync} from 'node:child_process';
import path from 'node:path';

delete process.env.VIDBRICKS_AGENT;
delete process.env.VIDBRICKS_PI;
process.env.VIDBRICKS_SYSTEM_PI='off';
process.env.npm_config_offline='true';
function run(name,...args){
  console.log('验收',name,...args);
  execFileSync(process.execPath,[path.join(import.meta.dirname,'verify-'+name+'.mjs'),...args],{stdio:'inherit'});
}
if(process.platform!=='win32')execFileSync('ffmpeg',['-version'],{stdio:'ignore'});
run('tsx-agent');
run('agent-media');
run('media-effects');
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
