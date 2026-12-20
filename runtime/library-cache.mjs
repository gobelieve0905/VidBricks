import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {stateDir} from '../src/state.mjs';

// Only a signed directory and content-addressed public packages. No briefs,
// project paths, search history or user media enter this shared cache.
export function libraryCache(home=stateDir,{maxBytes=48<<20,maxFiles=48}={}){
  const dir=path.join(home,'public-library-v1');
  const safe=name=>/^(catalog|[0-9a-f]{64})$/.test(name);
  function ready(){
    fs.mkdirSync(home,{recursive:true,mode:0o700});
    if(!fs.lstatSync(home).isDirectory())return false;
    fs.mkdirSync(dir,{recursive:true,mode:0o700});
    return fs.lstatSync(dir).isDirectory();
  }
  function read(name,limit){
    try{
      if(!safe(name)||!ready())return;
      const file=path.join(dir,name),stat=fs.lstatSync(file);
      if(stat.isFile()&&stat.size<=limit)return {bytes:fs.readFileSync(file),time:stat.mtimeMs};
    }catch{} // Cache failures never block production.
  }
  function write(name,bytes){
    let tmp;
    try{
      if(!safe(name)||!ready()||bytes.length>maxBytes)return;
      tmp=path.join(dir,randomUUID()+'.tmp');
      fs.writeFileSync(tmp,bytes,{flag:'wx',mode:0o600});
      fs.renameSync(tmp,path.join(dir,name));
      if(name==='catalog')return;
      const files=fs.readdirSync(dir).filter(n=>n!=='catalog'&&safe(n)).map(n=>{
        const file=path.join(dir,n),stat=fs.lstatSync(file);
        return stat.isFile()?{file,size:stat.size,time:stat.mtimeMs}:null;
      }).filter(Boolean).sort((a,b)=>b.time-a.time);
      let total=0;
      for(const [i,file] of files.entries()){
        total+=file.size;
        if(i>=maxFiles||total>maxBytes)fs.unlinkSync(file.file);
      }
    }catch{}finally{if(tmp)try{fs.unlinkSync(tmp);}catch{}}
  }
  return {read,write};
}
