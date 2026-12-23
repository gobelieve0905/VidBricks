import fs from 'node:fs';
import {fileURLToPath} from 'node:url';
import {testTag} from './desktop/test-package.mjs';
import {codexBundle} from '../src/client-plugins.mjs';

const out = process.env.VIDBRICKS_OUTPUT || fileURLToPath(new URL('../releases/', import.meta.url));
fs.mkdirSync(out, {recursive:true});
const tag=testTag();
const {version}=JSON.parse(fs.readFileSync(new URL('../package.json',import.meta.url)));
console.log(codexBundle(out,tag?version+'-'+tag:undefined));
