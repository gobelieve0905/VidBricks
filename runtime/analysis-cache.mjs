import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {assetFile} from '../src/content-project.mjs';
import {hash,saveJson} from '../src/files.mjs';
import {localFolder,readLocal} from './trial.mjs';

// Only structured analysis lives on disk. A missing or corrupt cache is a miss.
// Revalidate cached data just like a fresh model response.
export async function analysisCache(directory,manifest,items,config,signal){
  const digest=createHash('sha256');
  digest.update(JSON.stringify([1,config,items]));
  for(const {path:key} of items){
    signal?.throwIfAborted();
    const file=assetFile(directory,(manifest.publicDir??'public')+'/'+key);
    const contents=createHash('sha256');
    for await(const chunk of fs.createReadStream(file,{signal}))contents.update(chunk);
    digest.update(contents.digest());
  }
  const key=digest.digest('hex');
  // One slot per analysis kind and ordered media selection. Updating a file
  // or analysis version retires the previous result on the next write.
  const slot=hash(JSON.stringify([config.kind,items.map(r=>r.path)]));
  const file=path.join(localFolder(directory,'analysis'),slot+'.json');
  return {
    read(validate){
      try{
        const entry=readLocal(file);
        if(entry?.key===key)return validate(entry.value);
      }catch{/* Untrusted or interrupted cache write. */}
    },
    write(value){
      signal?.throwIfAborted();
      if(Buffer.byteLength(JSON.stringify(value))>256000)return;
      try{saveJson(file,{key,value});}catch{/* The validated result is still usable. */}
    }
  };
}
