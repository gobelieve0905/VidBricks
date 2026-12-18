import {generateKeyPairSync,sign} from 'node:crypto';
import {base,hotfixStore} from '../runtime/hotfix.mjs';
import {hash} from '../src/files.mjs';

export function fixture(home,request){
  const {privateKey,publicKey}=generateKeyPairSync('ed25519');
  function signed(sequence,entries={},override={}){
    const files=Object.fromEntries(Object.entries(entries).map(([name,source])=>[name,{source,sha256:hash(source)}]));
    const payload={format:'vidbricks-editor-v1',base,sequence,expires:Date.now()+60000,files,...override};
    const signature=sign(null,Buffer.from(JSON.stringify(payload)),privateKey).toString('base64');
    return Buffer.from(JSON.stringify({payload,signature}));
  }
  return {signed,key:publicKey,store:hotfixStore({home,key:publicKey,request})};
}
