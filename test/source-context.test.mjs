import {spawnSync} from 'node:child_process';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';

const lookup=(...args)=>spawnSync(process.execPath,['scripts/source-context.mjs',...args],{encoding:'utf8'});
test('读取嵌套函数和箭头函数，限制单个开发任务的源码输出',()=>{
  const file='runtime/src/editor/assistant.mjs';
  assert.match(lookup(file).stdout,/sendTurn@\d+-\d+/);
  const turn=lookup(file,'sendTurn');
  assert.match(turn.stdout,/^async function sendTurn/);
  assert(Buffer.byteLength(turn.stdout)<6000);
  assert.match(lookup('runtime/src/editor/assistant-service.mjs','chosenModel').stdout,/^chosenModel=/);
});
test('静态分析 TSX，不执行文件，不猜测同名方法',t=>{
  const dir=mkdtempSync(join(tmpdir(),'vb-source-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const file=join(dir,'view.tsx');
  writeFileSync(file,'throw Error("禁止运行");\nclass A { view(){return 1} }\nclass B { view(){return <b/>} }');
  assert.equal(lookup(file,'view').status,1);
  assert.equal(lookup(file,'missing').status,1);
  assert.equal(lookup(file,'view@3').stdout.trim(),'view(){return <b/>}');
});
