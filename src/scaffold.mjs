import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {readJson} from './files.mjs';

const home=path.resolve(import.meta.dirname,'..');
export async function createProject(root,{release,npm}={}) {
  const metadata=readJson(path.join(home,'package.json'));
  const filename=metadata.name+'-'+metadata.version+'.tgz';
  const input=release&&path.resolve(release);
  if(input&&(!input.endsWith('.tgz')||!fs.statSync(input).isFile()))throw Error('请提供当前版本 npm 发行包 .tgz');
  const write=(name,value)=>fs.writeFileSync(path.join(root,name),JSON.stringify(value,null,2)+'\n');
  fs.mkdirSync(root);
  try {
    fs.cpSync(path.join(home,'starter'),root,{recursive:true});
    const vendor=path.join(root,'vendor');
    fs.mkdirSync(vendor);
    if(input)fs.copyFileSync(input,path.join(vendor,filename));
    else await npm(['pack','--ignore-scripts','--quiet'],home,{...process.env,npm_config_pack_destination:vendor});
    const spec='file:vendor/'+filename;
    const project={name:'editable-video',private:true,type:'module',scripts:{
      studio:'vidbricks studio',check:'vidbricks check --layers',still:'vidbricks preview preview.png --frame=26',
      render:'vidbricks render video.mp4'
    },dependencies:{[metadata.name]:spec}};
    write('package.json',project);
    const lockPath=path.join(root,'dependency-lock.json');
    const lock=readJson(lockPath);
    lock.packages[''].dependencies=project.dependencies;
    const dep=lock.packages['node_modules/'+metadata.name];
    dep.version=metadata.version;
    dep.resolved=spec;
    dep.integrity='sha512-'+createHash('sha512').update(fs.readFileSync(path.join(vendor,filename))).digest('base64');
    write('package-lock.json',lock);
    fs.unlinkSync(lockPath);
  } catch (error) {fs.rmSync(root,{recursive:true,force:true});throw error;}
}
