import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const root=fileURLToPath(new URL('../',import.meta.url));
const source=path.join(root,'assets/remotion-studio-agent-icon.svg');
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'studio-icon-'));
const iconset=path.join(temp,'AppIcon.iconset');
fs.mkdirSync(iconset);
try {
  const sizes=[16,32,48,64,128,256,512,1024];
  for(const size of sizes){
    const png=path.join(temp,`icon-${size}.png`);
    execFileSync('/usr/bin/sips',['-s','format','png','-z',String(size),String(size),source,'--out',png],{stdio:'ignore'});
  }
  for(const size of [16,32,128,256,512]){
    const suffix=size===16?'16x16':size===32?'32x32':size===128?'128x128':size===256?'256x256':'512x512';
    fs.copyFileSync(path.join(temp,`icon-${size}.png`),path.join(iconset,`icon_${suffix}.png`));
    fs.copyFileSync(path.join(temp,`icon-${size*2}.png`),path.join(iconset,`icon_${suffix}@2x.png`));
  }
  execFileSync('/usr/bin/iconutil',['-c','icns',iconset,'-o',path.join(root,'macos/AppIcon.icns')]);
  const frames=[16,32,48,64,128,256].map(size=>fs.readFileSync(path.join(temp,`icon-${size}.png`)));
  const header=Buffer.alloc(6+16*frames.length);header.writeUInt16LE(0,0);header.writeUInt16LE(1,2);header.writeUInt16LE(frames.length,4);
  let offset=header.length;const chunks=[];
  for(let i=0;i<frames.length;i++){
    const size=[16,32,48,64,128,256][i],png=frames[i],entry=6+i*16;
    header[entry]=size===256?0:size;header[entry+1]=size===256?0:size;header[entry+2]=0;header[entry+3]=0;
    header.writeUInt16LE(1,entry+4);header.writeUInt16LE(32,entry+6);header.writeUInt32LE(png.length,entry+8);header.writeUInt32LE(offset,entry+12);
    chunks.push(png);offset+=png.length;
  }
  fs.writeFileSync(path.join(root,'windows/Studio.ico'),Buffer.concat([header,...chunks]));
  console.log(JSON.stringify({icns:path.join(root,'macos/AppIcon.icns'),ico:path.join(root,'windows/Studio.ico')}));
} finally {fs.rmSync(temp,{recursive:true,force:true})}
