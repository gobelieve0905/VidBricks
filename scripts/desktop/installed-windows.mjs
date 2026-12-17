// A fresh installation should match the portable build byte for byte,
// including dotfiles and empty directories. Only Inno's own files are new.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {sha} from './distribution.mjs';

export function verifyInstalled(portable,installed) {
  assert.notEqual(fs.realpathSync(portable),fs.realpathSync(installed));
  const result={files:0,directories:0,uninstaller:[]};
  function compare(relative) {
    const names=(base)=>fs.readdirSync(path.join(base,relative)).sort();
    const expected=names(portable),actual=names(installed).filter(name=>{
      if(relative||!/^unins\d{3}\.(?:dat|exe|msg)$/i.test(name))return true;
      assert(fs.lstatSync(path.join(installed,name)).isFile());
      result.uninstaller.push(name);
      return false;
    });
    assert.deepEqual(actual,expected,'Installed folder differs: '+(relative||'.'));
    for(const name of expected) {
      const entry=path.join(relative,name),a=path.join(portable,entry),b=path.join(installed,entry);
      const left=fs.lstatSync(a),right=fs.lstatSync(b);
      if(left.isDirectory()){
        assert(right.isDirectory(),entry);
        result.directories++;
        compare(entry);
      } else {
        assert(left.isFile()&&right.isFile(),entry);
        assert.equal(left.size,right.size,entry);
        assert.equal(sha(fs.readFileSync(a)),sha(fs.readFileSync(b)),entry);
        result.files++;
      }
    }
  }
  compare('');
  assert(result.files>0);
  return result;
}

if(import.meta.main) {
  const [portable,installed]=process.argv.slice(2);
  const result=verifyInstalled(portable,installed);
  assert(result.uninstaller.some(name=>name.endsWith('.exe')),'Missing Windows uninstaller');
  console.log(JSON.stringify(result));
}
