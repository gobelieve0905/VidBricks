import path from 'node:path';
import fs from 'node:fs';
import {sourceText} from '../src/files.mjs';

export function projectArt(directory,manifest) {
  const entry=manifest.art;
  if (!entry) return {};
  if (!/^src\/(?:[\w.-]+\/)*[\w.-]+\.[jt]sx?$/.test(entry)) throw Error('画面入口须为 src 下的 JSX 或 TSX');
  const sources=new Map();
  function resolve(name) {
    const base=path.posix.normalize(name);
    if (!base.startsWith('src/')) throw Error('画面组件只能引用 src 内的模块 '+name);
    for (const suffix of ['','.tsx','.jsx','.ts','.js','.mjs','/index.tsx','/index.jsx']) {
      const file=base+suffix;
      if (!/\.[cm]?[jt]sx?$/.test(file) || !fs.existsSync(path.join(directory,file))) continue;
      if (!sources.has(file)) sources.set(file,sourceText(directory,file));
      return {path:file,namespace:'drawing'};
    }
    throw Error('找不到画面组件 '+name);
  }
  return {plugins:[{name:'project-drawing',setup(build) {
    build.onResolve({filter:/^\.\.?\/project-art\.mjs$/,namespace:'file'},()=>resolve(entry));
    build.onResolve({filter:/.*/,namespace:'drawing'},async args=>{
      if (args.path==='vidbricks/legacy-drawing')return {path:path.join(import.meta.dirname,'src/legacy-drawing.tsx')};
      if (args.path.startsWith('.')) return resolve(path.posix.join(path.posix.dirname(args.importer),args.path));
      const helper=/^remotion-studio-agent\/(timing|transform|position)$/.exec(args.path);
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
