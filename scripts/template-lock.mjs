import fs from 'node:fs';
import path from 'node:path';
import {readJson} from '../src/files.mjs';

const root=path.resolve(import.meta.dirname,'..');
const {packages}=readJson(path.join(root,'package-lock.json'));
const {name,version,dependencies,bin,engines}=packages[''];
const spec='file:vendor/'+name+'-'+version+'.tgz';
packages['']={name:'editable-video',dependencies:{[name]:spec}};
packages['node_modules/'+name]={version,resolved:spec,dependencies,bin,engines};
const data={name:'editable-video',lockfileVersion:3,requires:true,packages};
const target=path.join(root,'starter/dependency-lock.json');
const text=JSON.stringify(data,null,2)+'\n';
if (process.argv.includes('--check')) {
  if (text!==fs.readFileSync(target,'utf8')) throw Error('样板锁与根依赖不一致');
} else fs.writeFileSync(target,text);
