import {legacyEngine} from '../../src/legacy-identity.mjs';
// Install the runtime and capture tools offline in a new tree with no starter,
// root dependencies or access to the prototype.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {execFileSync} from 'node:child_process';
import assert from 'node:assert/strict';

const repo = path.resolve(import.meta.dirname,'../..');
const editor = process.argv.includes('--editor');
const media = process.argv.includes('--media');
const qa = path.join(repo,media?'qa/vidbricks-p3':editor?'qa/vidbricks-editor':'qa/vidbricks-runtime');
fs.mkdirSync(qa,{recursive:true});
const output = fs.mkdtempSync(path.join(qa,'run-'));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(),'VidBricks 独立运行时 '));
console.log(output);
const env = {...process.env,VIDBRICKS_HOME:path.join(tmp,'home'),NODE_PATH:'',NODE_OPTIONS:'',npm_config_offline:'true'};
const run = (cwd,command,args)=>execFileSync(command,args,{cwd,env,stdio:'pipe',encoding:'utf8',timeout:240000});
const save = (name,content)=>fs.writeFileSync(path.join(output,name),content);
try {
  // Match the two module globs shipped in package.json, including lazy editor imports.
  const modules=['runtime','src'].flatMap(dir=>fs.readdirSync(path.join(repo,dir),{withFileTypes:true})
    .filter(entry=>entry.isFile()&&entry.name.endsWith('.mjs')).map(entry=>dir+'/'+entry.name));
  for (const file of ['package.json','assets/vidbricks-icon.svg','runtime/src','runtime/licenses','runtime/public','runtime/test/verify-stage.mjs',
    ...['audio.test','fixtures','media-demo','verify-media','verify-sync','verify-recovery','verify-delivery'].map(n=>'runtime/test/'+n+'.mjs'),
    'runtime/test/runtime.test.mjs','runtime/test/editor-gestures.test.mjs','runtime/test/types.tsx','runtime/test/verify-editor.mjs','runtime/test/ime-keys.mjs','runtime/tsconfig.json',
    'runtime/package.json','runtime/package-lock.json','runtime/vidbricks-project.json','runtime/vidbricks-refine.json','scripts/render',...modules]) {
    fs.cpSync(path.join(repo,file),path.join(tmp,file),{recursive:true,
      filter:source=>!['.cache','node_modules'].includes(path.basename(source))});
  }
  const dir = path.join(tmp,'runtime');
  for (const scope of ['runtime','scripts/render']) {
    const cwd = path.join(tmp,scope);
    run(cwd,'npm',['ci','--offline','--ignore-scripts','--no-audit','--no-fund']);
    const tree = run(cwd,'npm',['ls','--all','--json']);
    assert(!new RegExp(String.raw`"(?:${legacyEngine}|@${legacyEngine}/[^"]+)":`).test(tree));
    save(path.basename(cwd)+'-tree.json',tree);
  }
  save('tests.log',run(dir,'npm',['test']));
  save('rights.log',run(dir,'npm',['run','rights']));
  // Only mutate disposable installs. Exercise the actual build for missing notices.
  const failures = {};
  for (const file of ['react/LICENSE','typescript/ThirdPartyNoticeText.txt']) {
    const src = path.join(dir,'node_modules',file);
    fs.renameSync(src,src+'.missing');
    try {
      assert.throws(()=>run(dir,'node',['host.mjs','build']),err=>{
        const message='缺少版权、LICENSE 或 NOTICE node_modules/'+file;
        failures[file]=err.stderr?.split(/\r?\n/).find(line=>line.endsWith(message));
        return err.status===1&&Boolean(failures[file]);
      });
      assert(!fs.existsSync(path.join(dir,'dist')));
    } finally { fs.renameSync(src+'.missing',src); }
  }
  save('blocked.json',JSON.stringify(failures,null,2));
  run(dir,'node',['host.mjs','build',path.join(output,'preview')]);
  save('baseline.txt',run(repo,'git',['rev-parse','HEAD']));
  const scripts=media?['media','sync','recovery','delivery','media --long']:[editor?'editor':'stage'];
  for (const task of scripts) {
    const [name,...args]=task.split(' ');
    execFileSync(process.execPath,['test/verify-'+name+'.mjs',output,...args],{cwd:dir,env,stdio:'inherit',timeout:360000});
  }
} finally {
  fs.rmSync(tmp,{recursive:true,force:true});
}
