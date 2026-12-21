import fs from 'node:fs';
import path from 'node:path';
import {persist,emptyState,readState} from '../../src/author-history.mjs';
import {verifyWorkFiles as verify} from '../../src/author-workspace.mjs';
const fileName='.author-work.json';
export async function withAuthorFiles(args,privateFile,run){
  if(!args.studio||!args.author||!fs.existsSync(path.join(args.cwd,'.studio.json')))return run();
  const config=JSON.parse(fs.readFileSync(path.join(args.cwd,'.studio.json'),'utf8'));
  if(!config.author||config.adEdit||config.local&&!(config.selection&&config.access))return run();
  const file=path.join(args.cwd,fileName);
  // Repeated model turns in the same isolated folder resume the committed copy.
  const initial=fs.lstatSync(privateFile,{throwIfNoEntry:false});
  if(args.resetWorkspace&&fs.existsSync(file))persist(file,emptyState());
  else if(initial&&!args.resetWorkspace&&!fs.existsSync(file))persist(file,readState(privateFile,verify));
  const start=fs.lstatSync(file,{throwIfNoEntry:false});
  try{return await run();}
  finally{
    // Even a cancelled turn may have useful, fully committed research.
    const latest=fs.lstatSync(file,{throwIfNoEntry:false});
    if(latest?.ino!==start?.ino||latest?.mtimeMs!==start?.mtimeMs||args.resetWorkspace){
      const now=fs.lstatSync(privateFile,{throwIfNoEntry:false});
      if(args.workspaceCurrent?.()===false||now?.ino!==initial?.ino||now?.mtimeMs!==initial?.mtimeMs)args.report?.({phase:'commentary',text:'工作区已在另一窗口更新，保留已有记录'});
      else persist(privateFile,latest?readState(file,verify):emptyState());
    }
  }
}
