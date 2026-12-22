import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {shellIdentity} from '../scripts/render/prepare.mjs';
import {assertRendererIdentity} from '../scripts/render/renderer-contract.mjs';

test('渲染器身份包含实际字节摘要并拒绝文件漂移', t=>{
  const folder=fs.mkdtempSync(path.join(os.tmpdir(),'vb-renderer-id-'));
  t.after(()=>fs.rmSync(folder,{recursive:true,force:true}));
  const file=path.join(folder,process.platform==='win32'?'chrome-headless-shell.exe':'chrome-headless-shell');
  fs.writeFileSync(file,Buffer.from('renderer-one'));
  const expected=shellIdentity(file);
  assert.equal(expected.available,true);
  assert.match(expected.sha256,/^[a-f\d]{64}$/);
  fs.writeFileSync(file,Buffer.from('renderer-two'));
  const actual=shellIdentity(file);
  assert.notEqual(actual.sha256,expected.sha256);
  assert.throws(()=>assertRendererIdentity(expected,actual,'浏览器渲染器'),/sha256/);
});

test('缺少渲染工具时返回不可用身份而不是伪造版本',()=>{
  const identity=shellIdentity('/definitely/missing/chrome-headless-shell');
  assert.equal(identity.available,false);
  assert.equal(identity.sha256,null);
  assert.equal(identity.version,null);
  assert.equal(identity.verified,false);
});
