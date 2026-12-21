import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {discoverPi} from './legacy/pi-runtime.mjs';

test('Pi version checks reuse the same installation and notice a replaced CLI immediately',t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'模型 检测-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true,maxRetries:3}));
  const cli=path.join(root,'pi.cjs'),counter=path.join(root,'versions.txt');
  function replace(version){
    fs.writeFileSync(cli,"require('fs').appendFileSync("+JSON.stringify(counter)+",'x');console.log("+JSON.stringify(version)+");");
  }
  replace('1.10.0');
  assert.equal(discoverPi(cli).version,'1.10.0');
  assert.equal(discoverPi(cli).version,'1.10.0');
  assert.equal(fs.readFileSync(counter,'utf8'),'x');
  replace('1.10.100');
  assert.equal(discoverPi(cli).version,'1.10.100');
  assert.equal(fs.readFileSync(counter,'utf8'),'xx');
});
