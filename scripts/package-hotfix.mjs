import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {sign} from 'node:crypto';
import {hash} from '../src/files.mjs';
import {base,decode,preflight} from '../runtime/hotfix.mjs';

// Sign only the explicitly supplied, cumulative set of editor modules.
const [number,output,...names]=process.argv.slice(2);
if(!output||!names.length)throw Error('node scripts/package-hotfix.mjs <序号> <输出文件> <文件名... | --reset>');
const files=Object.create(null);
if(names.length!==1||names[0]!=='--reset'){
  for(const name of names){
    if(!/^(?:[a-z-]+\.mjs|editor\.css)$/.test(name)||Object.hasOwn(files,name))throw Error('无效或重复的编辑器文件名');
    const file=path.resolve(import.meta.dirname,'../runtime/src/editor',name);
    if(!fs.lstatSync(file).isFile())throw Error('不允许链接');
    const source=fs.readFileSync(file,'utf8');
    files[name]={source,sha256:hash(source)};
  }
}
const payload={format:'vidbricks-editor-v1',base,sequence:Number(number),expires:Date.now()+90*86400000,files};
await preflight(payload);
const key=fs.readFileSync(process.env.VIDBRICKS_SIGNING_KEY||path.join(os.homedir(),'.config','vidbricks-signing','editor.pem'));
const signature=sign(null,Buffer.from(JSON.stringify(payload)),key).toString('base64');
const bytes=Buffer.from(JSON.stringify({payload,signature})+'\n');
decode(bytes);
fs.writeFileSync(output,bytes,{flag:'wx'});
console.log(base+'-p'+number,bytes.length+' bytes',hash(bytes),output);
