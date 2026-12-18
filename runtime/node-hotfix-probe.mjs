import {parentPort,workerData} from 'node:worker_threads';
import {nodeModules} from './node-hotfix.mjs';

try {
  await nodeModules(workerData);
  parentPort.postMessage({ok:true});
}catch(error){
  parentPort.postMessage({ok:false,error:error.message});
}
