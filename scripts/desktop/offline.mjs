import {engineFolder} from '../../src/legacy-identity.mjs';
// Loaded only by the clean-install test. Record module resolution and reject
// non-loopback Node connections without changing the machine's network.
import fs from 'node:fs';
import net from 'node:net';
import {registerHooks} from 'node:module';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
const file=path.join(process.env.VIDBRICKS_AUDIT,process.pid+'.jsonl');
const record=obj=>fs.appendFileSync(file,JSON.stringify(obj)+'\n');
const loaded=new Set();
registerHooks({resolve(name,context,next){
  const result=next(name,context);
  if(result.url.startsWith('file:')&&!loaded.has(result.url)) {
    loaded.add(result.url);
    const source=fileURLToPath(result.url);
    record({source});
    if(engineFolder.test(source))throw Error('Unexpected legacy engine '+source);
  }
  return result;
}});
const connect=net.Socket.prototype.connect;
net.Socket.prototype.connect=function(...args) {
  const options=Array.isArray(args[0])?args[0][0]:args[0];
  const host=typeof options==='object'?options?.host:typeof args[1]==='string'?args[1]:undefined;
  if(host&&!['127.0.0.1','localhost','::1'].includes(host)){
    record({blocked:host});throw Error('Offline test denied external access '+host);
  }
  return connect.apply(this,args);
};
