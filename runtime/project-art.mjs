import path from 'node:path';
import fs from 'node:fs';
import {sourceText} from '../src/files.mjs';

export function projectArt(directory,manifest,pending) {
  const entry=manifest.art;
  if (!entry) return {};
  if (!/^src\/(?:[\w.-]+\/)*[\w.-]+\.[jt]sx?$/.test(entry)) throw Error('画面入口须为 src 下的 JSX 或 TSX');
  const sources=new Map();
  function resolve(name) {
    const base=path.posix.normalize(name);
    if (!base.startsWith('src/')) throw Error('画面组件只能引用 src 内的模块 '+name);
    for (const suffix of ['','.tsx','.jsx','.ts','.js','.mjs','/index.tsx','/index.jsx']) {
      const file=base+suffix;
      if (!/\.[cm]?[jt]sx?$/.test(file) || (!pending?.has(file)&&!fs.existsSync(path.join(directory,file)))) continue;
      if (!sources.has(file)) sources.set(file,pending?.get(file)??sourceText(directory,file));
      return {path:file,namespace:'drawing'};
    }
    throw Error('找不到画面组件 '+name);
  }
  // esbuild erases type-only dependencies. Carry them into the trial
  // directory as well so the next round can edit and type-check them.
  async function includeTypes(){
    const {default:ts}=await import('typescript');
    for(const [file,text] of sources){
      if(!/\.tsx?$/.test(file))continue;
      for(const {fileName} of ts.preProcessFile(text,true,true).importedFiles){
        if(!fileName.startsWith('.'))continue;
        const target=path.posix.join(path.posix.dirname(file),fileName);
        const dir=file.match(/^src\/ai-[a-f0-9]{32}\//)?.[0];
        if(dir&&file!==dir+'index.tsx'&&!target.startsWith(dir))throw Error('组件类型只能引用同一版本内的模块');
        resolve(target);
      }
    }
  }
  return {includeTypes,plugins:[{name:'project-drawing',setup(build) {
    build.onResolve({filter:/^\.\.?\/project-art\.mjs$/,namespace:'file'},()=>resolve(entry));
    build.onResolve({filter:/.*/,namespace:'drawing'},async args=>{
      if (args.path==='vidbricks/legacy-drawing')return {path:path.join(import.meta.dirname,'src/legacy-drawing.tsx')};
      if (args.path.startsWith('.')){
        const target=path.posix.join(path.posix.dirname(args.importer),args.path);
        const dir=args.importer.match(/^src\/ai-[a-f0-9]{32}\//)?.[0];
        if(dir&&args.importer!==dir+'index.tsx'&&!target.startsWith(dir))throw Error('生成组件只能引用同一版本内的模块');
        return resolve(target);
      }
      const helper=/^vidbricks\/(timing|transform|position)$/.exec(args.path);
      if(helper)return {path:path.resolve(import.meta.dirname,'../src/'+helper[1]+'.mjs')};
      if (['react','react/jsx-runtime'].includes(args.path)) {
        return build.resolve(args.path,{kind:args.kind,resolveDir:import.meta.dirname});
      }
      throw Error('组件未支持依赖 '+args.path+' · '+args.importer);
    });
    build.onLoad({filter:/.*/,namespace:'drawing'},({path:file})=>({
      contents:sources.get(file),loader:/tsx?$/.test(file)?'tsx':'jsx'
    }));
  }}],sources};
}
