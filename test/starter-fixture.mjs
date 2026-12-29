import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Local conversations, versions and installed dependencies are not part of
// the example. Walking those trees can also stall a live editor's event loop.
const privateFolders=new Set(['.vidbricks','.git','node_modules']);
export function copyStarter(directory){
  fs.cpSync(path.resolve(import.meta.dirname,'../starter'),directory,{
    recursive:true,filter:file=>!privateFolders.has(path.basename(file).toLowerCase())
  });
  return directory;
}

export function starterFixture(t){
  const directory=fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()),'VidBricks starter '));
  t.after(()=>fs.rmSync(directory,{recursive:true,force:true,maxRetries:3}));
  return copyStarter(directory);
}
