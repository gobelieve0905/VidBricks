import {createHash} from 'node:crypto';
import {isMarkedAsUntransferable,parentPort,workerData} from 'node:worker_threads';
import {screenshotPixels} from './screenshot.mjs';

// One request at a time. Only transfer owned buffers, never a Node pool slab.
const {width,height}=workerData;
parentPort.on('message',({encoded,spare})=>{
  const pixels=screenshotPixels(encoded,width,height,spare);
  const checksum=createHash('sha256').update(pixels).digest('hex');
  const owned=pixels.byteLength===pixels.buffer.byteLength&&!isMarkedAsUntransferable(pixels.buffer);
  parentPort.postMessage({pixels,checksum},owned?[pixels.buffer]:[]);
});
