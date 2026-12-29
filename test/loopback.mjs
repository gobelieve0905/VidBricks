import net from 'node:net';
import {test as nodeTest} from 'node:test';

let available;
export async function loopbackAvailable(){
  if(available!==undefined)return available;
  available=await new Promise(resolve=>{
    const server=net.createServer();
    const fail=()=>{server.close();resolve(false);};
    server.once('error',fail);
    try{server.listen(0,'127.0.0.1',()=>server.close(()=>resolve(true)));}
    catch{fail();}
  });
  return available;
}

// Network-backed tests remain unchanged on normal desktop hosts. In a managed
// runner that denies loopback sockets, skip only the tests that cannot execute
// their transport and leave the stdio/file-transport coverage active.
export function loopbackTest(name, options, fn){
  if(typeof options==='function'){fn=options;options={};}
  return nodeTest(name,options,async t=>{
    if(!await loopbackAvailable()){
      t.skip('当前环境禁止 127.0.0.1 回环监听');
      return;
    }
    return fn(t);
  });
}
