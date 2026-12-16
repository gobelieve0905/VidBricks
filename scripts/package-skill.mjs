import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const root=fileURLToPath(new URL('../',import.meta.url));
const {version}=JSON.parse(fs.readFileSync(path.join(root,'package.json'),'utf8'));
const out=path.join(root,'releases');
fs.mkdirSync(out,{recursive:true});
const basename=`remotion-studio-refinement-skill-v${version}`;
const markdown=path.join(out,`${basename}.md`);
fs.copyFileSync(path.join(root,'skills/remotion-studio-refinement/SKILL.md'),markdown);
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'studio-skill-'));
const bundle=path.join(temp,basename);
const files=['skills/remotion-studio-refinement/SKILL.md','README.md','POSITION-V1.md','TRANSFORM-V2.md','TIMING-V1.md','CONTENT-V1.md','LAYERS-V1.md','STUDIO-EDITING-V1.md','starter/README.md','starter/src/index.jsx','starter/remotion-agent-project.json'];
try {
  for(const file of files){
    const dest=path.join(bundle,file);
    fs.mkdirSync(path.dirname(dest),{recursive:true});
    fs.copyFileSync(path.join(root,file),dest);
  }
  const zip=path.join(out,`${basename}.zip`);
  if(process.platform==='win32')execFileSync('tar.exe',['-a','-cf',zip,'-C',temp,basename],{windowsHide:true});
  else execFileSync('/usr/bin/zip',['-qr',zip,basename],{cwd:temp});
  console.log(JSON.stringify({markdown,zip,version}));
} finally {fs.rmSync(temp,{recursive:true,force:true})}
