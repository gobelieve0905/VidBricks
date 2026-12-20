import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {guides,adGuides,director} from '../src/video-guide.mjs';

const root=fileURLToPath(new URL('../',import.meta.url));
const {version}=JSON.parse(fs.readFileSync(path.join(root,'package.json'),'utf8'));
const out=path.resolve(process.env.VIDBRICKS_OUTPUT||path.join(root,'releases'));
fs.mkdirSync(out,{recursive:true});
const basename=`VidBricks-Skill-v${version}`;
const markdown=path.join(out,`${basename}.md`);
const entry=path.join(root,guides.skill);
const modules=Object.entries(guides).filter(([,file])=>file.startsWith('skills/vidbricks/references/'));
const inline=fs.readFileSync(entry,'utf8').replace(/\[([\w-]+)\]\(references\/[\w-]+\.md\)/g,'附录 $1');
const appendices=[...modules,...Object.entries(adGuides)].map(([name,file])=>{
  let body=fs.readFileSync(path.join(root,file),'utf8');
  if(name===director)body=body.replace(/^---[^]*?---\s*/,'')
    .replace(/\[([^\]]+)\]\(references\/([\w-]+)\.md\)/g,'$1（附录 ad-$2）');
  return '## 附录 '+name+'\n\n'+body;
});
fs.writeFileSync(markdown,[inline,...appendices].join('\n'));
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'studio-skill-'));
const bundle=path.join(temp,basename);
const skill=path.join(bundle,path.dirname(guides.skill));
try {
  // Installing the skill folder alone must also bring its runnable scaffold.
  fs.mkdirSync(path.join(skill,'assets'),{recursive:true});
  fs.mkdirSync(path.join(skill,'references'));
  fs.copyFileSync(path.join(root,'LICENSE'),path.join(skill,'LICENSE'));
  fs.copyFileSync(entry,path.join(skill,'SKILL.md'));
  for(const [name,file] of Object.entries(guides)){
    if(Object.hasOwn(adGuides,name)){
      const target=path.join(bundle,file);
      fs.mkdirSync(path.dirname(target),{recursive:true});
      fs.copyFileSync(path.join(root,file),target);
    }else if(name!=='skill') fs.copyFileSync(path.join(root,file),path.join(skill,'references',name+'.md'));
  }
  const options=process.argv.slice(2);
  if(options.length) {
    if(options.length!==2||options[0]!=='--package')throw Error('Usage: node scripts/package-skill.mjs [--package file.tgz]');
    options[1]=path.resolve(options[1]);
  }
  execFileSync(process.execPath,[path.join(root,'bin.mjs'),'init',path.join(skill,'assets','project'),...options],{cwd:root});
  const zip=path.join(out,`${basename}.zip`);
  // Build a fresh archive so deleted files cannot survive an earlier package.
  const archive=path.join(temp,basename+'.zip');
  if(process.platform==='win32')execFileSync('tar.exe',['-a','-cf',archive,'-C',temp,basename],{windowsHide:true});
  else execFileSync('/usr/bin/zip',['-qr',archive,basename],{cwd:temp});
  fs.copyFileSync(archive,zip);
  console.log(JSON.stringify({markdown,zip,version}));
} finally {fs.rmSync(temp,{recursive:true,force:true})}
