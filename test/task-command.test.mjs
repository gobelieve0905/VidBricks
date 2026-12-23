import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {test} from 'node:test';
import {taskChannel} from '../src/agent-channel.mjs';

function channel(t,catalog){
  const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),"vb 项目 A & B-")));
  return taskChannel({root,entry:{protocol:'codex'},signal:AbortSignal.timeout(30000),
    catalog,execute:async()=>({content:[]})}).then(link=>{
    t.after(async()=>{await link.close();fs.rmSync(root,{recursive:true,force:true});});
    return {...link,root};
  });
}

test('编辑器仅认可当前工作目录、当前工具目录和原始启动文件',async t=>{
  const a=await channel(t,{video_begin:{},video_frames:{}});
  const b=await channel(t,{studio_selection:{},project_context:{}});
  const check=a.allowsTaskCommand;
  const command=a.command+" --files --collect video_frames '"+JSON.stringify({path:'素材/镜头 1.mp4',frames:[1,5]})+"'";
  assert(check(command,a.root));
  assert(b.allowsTaskCommand(b.command+' --json studio_selection',b.root));
  assert(!check(command,b.root));
  assert(!check(b.command+' project_context',a.root));
  assert(!check(command));
  const args=[process.execPath,path.relative(a.root,a.location),'video_begin','{"prompt":"字卡; A | B"}'];
  assert(check(args,a.root));
  assert(!check([process.execPath,'-e',...args.slice(1)],a.root));
  if(!a.windows){
    const line=args.slice(0,3).join(' ')+" '"+args.at(-1)+"'";
    assert(check('/bin/zsh -lc '+JSON.stringify(line),a.root));
    assert(check(['/bin/bash','-c',line],a.root));
    assert(!check(['/bin/bash','-c echo',line],a.root));
    assert(!check('/bin/sh -c '+JSON.stringify(line+' && other'),a.root));
    assert(!check('/bin/zsh -lc '+JSON.stringify(line.replace('字卡','$(other)')),a.root));
  }
  for(const suffix of ['; other',' && other',' | other',' >output',' $(other)','\nother',' @outside',' -',
    " '{not json}'"," '{}' extra"]){
    assert(!check(a.command+' video_begin'+suffix,a.root),suffix);
  }
  assert(!check(a.command+' project_context',a.root));
  for(const file of [a.location,path.join(a.folder,'skill-manifest.mjs')]){
    const original=fs.readFileSync(file);
    fs.writeFileSync(file,Buffer.alloc(original.length));
    assert(!check(command,a.root));
    fs.writeFileSync(file,original);
    assert(check(command,a.root));
  }
  if(!a.windows){
    const target=path.join(a.root,'alias.mjs');
    fs.renameSync(a.location,target);
    fs.symlinkSync(target,a.location);
    assert(!check(command,a.root));
  }
  await b.close();
  assert(!b.allowsTaskCommand(b.command+' project_context',b.root));
});
