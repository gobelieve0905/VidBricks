import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {sign} from 'node:crypto';
import {parseArgs} from 'node:util';
import {hash} from '../src/files.mjs';
import {base,decode,preflight} from '../runtime/hotfix.mjs';
import {nodeFiles} from '../runtime/node-hotfix.mjs';

const {positionals:[number,output,...names],values:{reset,rollout,revoke}}=parseArgs({
  allowPositionals:true,options:{reset:{type:'boolean'},rollout:{type:'string'},revoke:{type:'string'}}
});
if(!output||reset&&names.length||!reset&&!names.length&&!revoke||
  rollout!==undefined&&!/^\d+$/.test(rollout)||revoke!==undefined&&!/^\d+(,\d+)*$/.test(revoke))
  throw Error('node scripts/package-hotfix.mjs <序号> <输出文件> [文件名... | --reset] [--rollout 0-100] [--revoke 1,2]');
const files=Object.create(null);
for(const name of names){
  const node=nodeFiles.has(name);
  if(!node&&!/^(?:[a-z-]+\.mjs|editor\.css)$/.test(name)||Object.hasOwn(files,name))throw Error('无效或重复的补丁文件名');
  const file=path.resolve(import.meta.dirname,'../runtime',node?name.slice(5):'src/editor/'+name);
  if(!fs.lstatSync(file).isFile())throw Error('不允许链接');
  const source=fs.readFileSync(file,'utf8');
  files[name]={source,sha256:hash(source)};
}
// A standalone withdrawal never installs an empty reset on healthy clients.
const withdrawal=revoke&&!reset&&!names.length;
if(withdrawal&&rollout!==undefined)throw Error('单独撤回不接受灰度比例');
const modern=revoke||rollout!==undefined||names.some(name=>nodeFiles.has(name));
const payload={format:modern?'vidbricks-hotfix-v2':'vidbricks-editor-v1',base,
  sequence:Number(number),expires:Date.now()+90*86400000,files};
if(rollout!==undefined||withdrawal)payload.rollout=withdrawal?0:Number(rollout);
if(revoke)payload.revoke=revoke.split(',').map(Number);
await preflight(payload,{signing:true});
const key=fs.readFileSync(process.env.VIDBRICKS_SIGNING_KEY||path.join(os.homedir(),'.config','vidbricks-signing','editor.pem'));
const signature=sign(null,Buffer.from(JSON.stringify(payload)),key).toString('base64');
const bytes=Buffer.from(JSON.stringify({payload,signature})+'\n');
decode(bytes);
fs.writeFileSync(output,bytes,{flag:'wx'});
console.log(base+'-p'+number,bytes.length+' bytes',hash(bytes),output);
