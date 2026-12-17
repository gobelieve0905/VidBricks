import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {hash,sourceText,saveJson} from './files.mjs';
import {checkPositionProject} from './position-check.mjs';

// Clock-only upgrades keep custom drawings intact. Legacy engines use migrate.
export async function migrateAnimation(source,destination,{npm,agentRoot,stretch=[]}){
  const root=fs.realpathSync(source);
  const target=path.join(fs.realpathSync(path.dirname(destination)),path.basename(destination));
  if(target===root||target.startsWith(root+path.sep)||fs.existsSync(target))
    throw Error('请选择原工程外尚不存在的目录');
  const report=checkPositionProject(root,{requireLayers:true});
  const spec=JSON.parse(sourceText(root,'remotion-agent-project.json'));
  const ids=new Set(stretch);
  for(const scene of spec.compositions){
    if(!scene.animationVersion){
      for(const n of scene.objects)if(['animation','timeMode','sync','clock'].some(key=>Object.hasOwn(n,key)))
        throw Error(`旧图层 ${n.id} 使用了动画保留字段，请先确认其含义`);
      scene.animationVersion=1;
      scene.defaultTimeMode='source';
    }
    for(const n of scene.objects)if(!n.audio&&ids.delete(n.id))n.timeMode='stretch';
  }
  if(ids.size)throw Error('找不到画面层 '+[...ids].join(', '));
  const pkg=JSON.parse(sourceText(root,'package.json'));
  const name='remotion-studio-agent';
  const temporary=fs.mkdtempSync(path.join(os.tmpdir(),'animation-package-'));
  const stage=fs.mkdtempSync(path.join(path.dirname(target),'.animation-migration-'));
  try{
    fs.cpSync(root,stage,{recursive:true,filter:file=>{
      if(file===root)return true;
      const base=path.basename(file);
      if(base.startsWith('.')||['node_modules','dist','build','coverage','out'].includes(base))return false;
      if(fs.lstatSync(file).isSymbolicLink())throw Error('迁移前请将符号链接换为工程内文件 '+file);
      return true;
    }});
    saveJson(path.join(stage,'remotion-agent-project.json'),spec);
    await npm(['pack','--ignore-scripts','--quiet'],agentRoot,{...process.env,npm_config_pack_destination:temporary});
    const archive=fs.readdirSync(temporary).find(file=>file.endsWith('.tgz'));
    const bytes=fs.readFileSync(path.join(temporary,archive));
    const file='vendor/animation-'+hash(bytes).slice(0,16)+'.tgz';
    fs.mkdirSync(path.join(stage,'vendor'),{recursive:true});
    fs.writeFileSync(path.join(stage,file),bytes);
    const dependencies=pkg.dependencies?.[name]?pkg.dependencies:pkg.devDependencies;
    dependencies[name]='file:'+file;
    saveJson(path.join(stage,'package.json'),pkg);
    await npm(['install','--ignore-scripts','--no-audit','--no-fund','--prefer-offline','--fetch-retries=1'],stage);
    checkPositionProject(stage,{requireLayers:true,edits:true});
    if(fs.existsSync(target))throw Error('迁移目录已被占用');
    fs.renameSync(stage,target);
    return {target,warnings:report.warnings??[]};
  }finally{
    fs.rmSync(temporary,{recursive:true,force:true});
    fs.rmSync(stage,{recursive:true,force:true});
  }
}
