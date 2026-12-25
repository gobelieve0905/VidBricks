// The build takes a reviewed Node distribution, not the workstation's global
// package directory. The user's npm settings and global plugins never ship.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {createHash,randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {setTimeout as delay} from 'node:timers/promises';
import {pipeline} from 'node:stream/promises';

const cache=path.resolve(process.env.VIDBRICKS_BUILD_CACHE||'.cache/desktop');
export const version='24.22.1';
export const platforms={
  'darwin-arm64':{ext:'.tar.gz',archive:'89c682593d76cd44233fa53b1563264e7de9cbb189cad169135c5b4fadfbc0a7',
    node:'6f32069480ec14d52b6d7b1f3c7124cfbbc46203abf5ddf5c65b127435f3f329'},
  'win-x64':{ext:'.zip',archive:'d2046d28c2c3dcd211ac5145c0bf30e2047ef9dfb306693c8c6e2eccd8b95fa5',
    node:'d702daa815eabbff763c7d3808e235cf031cf2ca70211b56847bc72f51e240e5'}
};
const extra=[
  ['Sigstore-Apache-2.0.txt','sigstore/sigstore-js/c1dc7d4778a450787fc72b083f2490ad02b714c6/LICENSE','364a130d2ca340bd56eb1e6d045fc6929bb0f9d0aa018f2c1949b29517e1cdd0'],
  ['CC-BY-3.0.txt','spdx/license-list-data/main/text/CC-BY-3.0.txt','e6bc9e9c474700b708f568bac9e5a8a9bcb2b1dad53442f5ba449fcb848b8e76'],
  ['CC0-1.0.txt','spdx/license-list-data/main/text/CC0-1.0.txt','a2010f343487d3f7618affe54f789f5487602331c0a8d03f49e9a7c547cf0499'],
  ['ISC.txt','spdx/license-list-data/main/text/ISC.txt','521c6f0ed8e64736684f89843d16a4df6b4b7449acbcfc6ca6630a3037ca8c53']
];
export const inno=['Inno-Setup-LICENSE.txt','jrsoftware/issrc/is-6_7_4/license.txt','2e5346868c2a18434489824e11d65c3031620f792fefc415d05f19cd441abf5c'];
export const sha=data=>createHash('sha256').update(data).digest('hex');
export function check(file,digest) {
  if(!fs.lstatSync(file).isFile()||sha(fs.readFileSync(file))!==digest)throw Error('SHA-256 校验失败 '+file);
}
export async function download(url,file,{request=fetch,sleep=delay}={}) {
  for(let attempt=0;;attempt++) {
    const signal=AbortSignal.timeout(180000);
    let response;
    try {
      response=await request(url,{signal});
      if(!response.ok) {
        await response.body?.cancel();
        throw Error('下载失败 '+url+' HTTP '+response.status);
      }
      await pipeline(response.body,fs.createWriteStream(file,{flags:'wx'}),{signal});
      return;
    } catch(error) {
      const status=response?.status;
      if(attempt>=3||(!signal.aborted&&!(status===429||status===408||status>=500||
        error instanceof TypeError||['ECONNRESET','ETIMEDOUT'].includes(error.code))))throw error;
      fs.rmSync(file,{force:true});
      const retry=Number(response?.headers.get('retry-after'));
      const seconds=Math.min(60,Math.max(2**attempt,Number.isFinite(retry)?retry:0));
      console.warn(error.message+'，'+seconds+' 秒后重试');
      await sleep(seconds*1000);
    }
  }
}
async function get({name,url,sha256}) {
  const dest=path.join(cache,name);
  if(!fs.existsSync(dest)) {
    const temp=dest+'.'+randomUUID()+'.tmp';
    try {
      await download(url,temp);
      check(temp,sha256);
      fs.renameSync(temp,dest);
    } finally {fs.rmSync(temp,{force:true});}
  }
  check(dest,sha256);
  return dest;
}
async function prepareInputs(platform) {
  const build=platforms[platform],win=platform==='win-x64';
  if(!build)throw Error('未知桌面平台 '+platform);
  fs.mkdirSync(cache,{recursive:true});
  const source='node-v'+version+'-'+platform,name=source+build.ext;
  const url='https://nodejs.org/dist/v'+version+'/'+name;
  const inputs=[{name,url,sha256:build.archive},...(win?[...extra,inno]:extra).map(([name,id,sha256])=>
    ({name,url:'https://raw.githubusercontent.com/'+id,sha256}))];
  const [archive,...copies]=await Promise.all(inputs.map(get));
  return {source,archive,copies,inputs};
}
export async function distribute(resources,platform) {
  const {source,archive,copies,inputs}=await prepareInputs(platform);
  const build=platforms[platform],win=platform==='win-x64';
  const stage=fs.mkdtempSync(path.join(os.tmpdir(),'vidbricks-tools-'));
  try {
    if(win&&process.platform!=='win32')execFileSync('/usr/bin/ditto',['-x','-k',archive,stage]);
    else execFileSync(process.platform==='win32'?'tar.exe':'/usr/bin/tar',['-xf',archive,'-C',stage]);
    const base=path.join(stage,source);
    const file=path.join(base,win?'node.exe':'bin/node');
    check(file,build.node);
    const runtime=path.join(resources,'runtime'),licenses=path.join(resources,'licenses');
    fs.mkdirSync(runtime,{recursive:true});fs.mkdirSync(licenses,{recursive:true});
    fs.copyFileSync(file,path.join(runtime,path.basename(file)));
    fs.copyFileSync(path.join(base,'LICENSE'),path.join(licenses,'Node-LICENSE.txt'));
    fs.cpSync(path.join(base,win?'node_modules/npm':'lib/node_modules/npm'),path.join(resources,'npm'),
      {recursive:true,verbatimSymlinks:true,force:false,errorOnExist:true});
    for(const copy of copies)fs.copyFileSync(copy,path.join(licenses,path.basename(copy)));
    fs.writeFileSync(path.join(licenses,'sources.json'),JSON.stringify(inputs,null,2)+'\n');
  } finally {fs.rmSync(stage,{recursive:true,force:true,maxRetries:3});}
}
if(import.meta.main) {
  if(process.argv[2]==='--prefetch')await prepareInputs(process.argv[3]);
  else await distribute(path.resolve(process.argv[2]),process.argv[3]);
}
