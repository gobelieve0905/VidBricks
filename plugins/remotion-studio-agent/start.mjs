// Codex sets cwd to the installed plugin root. Resolve the app on this machine,
// never from the project being edited or from paths on the build machine.
import {spawn} from 'node:child_process';
import {statSync} from 'node:fs';
import {homedir} from 'node:os';
import path from 'node:path';

const windows = process.platform === 'win32';
const override = process.env.VIDBRICKS_APP_DIR || process.env.REMOTION_STUDIO_AGENT_DIR;
// An in-place Windows upgrade can keep the original installation directory.
const roots = override ? [override] : ['VidBricks', 'Remotion Studio Agent'].flatMap(name => windows
  ? [path.join(process.env.LOCALAPPDATA || path.join(homedir(), 'AppData', 'Local'), 'Programs', name)]
  : ['/Applications', path.join(homedir(), 'Applications')].map(dir => path.join(dir, name + '.app')));
const file = name => statSync(name, {throwIfNoEntry:false})?.isFile();
const runtime = windows ? 'runtime/node.exe' : 'runtime/node';
const root = roots.filter(dir => path.isAbsolute(dir))
  .map(dir => dir.endsWith('.app') ? path.join(dir, 'Contents/Resources') : dir)
  .find(dir => file(path.join(dir, runtime)) && file(path.join(dir, 'agent/bin.mjs')));
if (!root) {
  console.error('找不到 VidBricks。请安装桌面应用，或将 VIDBRICKS_APP_DIR 设为 .app 或 Windows 安装目录的绝对路径。');
  process.exit(1);
}

const child = spawn(path.join(root, runtime), [path.join(root, 'agent/bin.mjs'), 'mcp', '--app', '--stdio'],
  {stdio:'inherit', windowsHide:true});
child.on('error', error => { console.error(error.message); process.exitCode = 1; });
child.on('exit', code => { process.exitCode = code ?? 1; });
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => child.kill(signal));
