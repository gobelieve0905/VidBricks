import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {generateKeyPairSync} from 'node:crypto';

// Run once per publisher. Never replace a key trusted by existing installations.
const output=path.resolve(import.meta.dirname,'../runtime/hotfix-key.mjs');
const dir=path.join(os.homedir(),'.config','vidbricks-signing');
const file=path.join(dir,'editor.pem');
if(fs.existsSync(output)||fs.existsSync(file))throw Error('签名密钥或公钥已存在，未覆盖');
const {privateKey,publicKey}=generateKeyPairSync('ed25519');
fs.mkdirSync(dir,{recursive:true,mode:0o700});
fs.writeFileSync(file,privateKey.export({format:'pem',type:'pkcs8'}),{flag:'wx',mode:0o600});
fs.writeFileSync(output,'// Ed25519 publisher key. Ship key changes through a full release.\nexport default '+
  JSON.stringify(publicKey.export({format:'pem',type:'spki'}))+';\n',{flag:'wx'});
console.log('请单独安全备份私钥',file);
