// Run the additional end-to-end scenarios that must stay identical on the
// Windows and macOS runners. Each scenario owns its disposable workspace and
// uses the same independent renderer prepared by the workflow.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {pathToFileURL} from 'node:url';

const root=path.resolve(import.meta.dirname,'../..');
const run=(name,args,extra={})=>{
  console.log(`▶ ${name}`);
  execFileSync(process.execPath,args,{cwd:root,env:{...process.env,...extra},stdio:'inherit'});
};

run('桌面首启内容与焦点一致性',['scripts/desktop-parity-smoke.mjs']);
run('窗口精修与候选回退',['runtime/test/verify-window-precision.mjs']);
run('附图交接与版本复核',['runtime/test/verify-agent-media.mjs']);
run('离线生产预检',['runtime/test/verify-production-offline.mjs','--preflight']);
run('离线生产队列、暂停和恢复',['runtime/test/verify-production-offline.mjs']);

const {shellPath}=await import(pathToFileURL(path.join(root,'scripts/render/prepare.mjs')));
const shell=shellPath();
if(!shell)throw Error('未找到独立 chrome-headless-shell，无法执行便携工程场景');
run('便携工程导入、保存与重开',['runtime/test/verify-portable.mjs'],{VIDBRICKS_TEST_SHELL:shell});

const recoveryRoot=fs.mkdtempSync(path.join(process.env.RUNNER_TEMP||os.tmpdir(),'vidbricks-cross-platform-'));
try {
  run('崩溃恢复、磁盘满、取消与残留进程清理',['runtime/test/verify-recovery.mjs',recoveryRoot]);
} finally {
  fs.rmSync(recoveryRoot,{recursive:true,force:true,maxRetries:3});
}
console.log('PASS 跨平台完整场景矩阵');
