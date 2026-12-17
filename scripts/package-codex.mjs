import fs from 'node:fs';
import {fileURLToPath} from 'node:url';
import {codexBundle} from '../src/client-plugins.mjs';

const out = process.env.VIDBRICKS_OUTPUT || fileURLToPath(new URL('../releases/', import.meta.url));
fs.mkdirSync(out, {recursive:true});
console.log(codexBundle(out));
