import path from 'node:path';
import {projectArt} from '../runtime/project-art.mjs';
import {generated} from '../runtime/src/generated.mjs';
import {createRequire} from 'node:module';
import {prepare} from '../runtime/host.mjs';

// TypeScript uses forward slashes for its default library on Windows too.
// Compare resolved paths on both sides, keeping the directory boundary.
export function declarationAccess(directory,sources,libraries,paths=path){
  const allowed=new Set([...sources].map(f=>paths.resolve(directory,f)));
  const prefixes=libraries.map(dir=>paths.resolve(dir)+paths.sep);
  return name=>{
    const file=paths.resolve(name);
    return allowed.has(file)||prefixes.some(prefix=>file.startsWith(prefix))&&
      (file.endsWith('.d.ts')||paths.basename(file)==='package.json');
  };
}

// Compile browser modules without evaluating any of them in the CLI. Run the
// type checker with host-owned declarations even for an uninstalled project.
export async function checkDrawings(directory) {
  const snapshot=await prepare({directory});
  const files=snapshot.inputs.filter(name=>name.startsWith('drawing:')).map(name=>name.slice(8));
  if (files.some(name=>/\.tsx?$/.test(name))) {
    const {default:ts}=await import('typescript');
    const types=path.dirname(createRequire(import.meta.url).resolve('@types/react/package.json'));
    const opts={target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext,moduleResolution:ts.ModuleResolutionKind.Bundler,
      allowJs:true,noEmit:true,skipLibCheck:true,strict:true,jsx:ts.JsxEmit.ReactJSX,types:[],
      paths:{react:[path.join(types,'index.d.ts')],'react/*':[path.join(types,'*')]}};
    const roots=files.map(f=>path.resolve(directory,f));
    const host=ts.createCompilerHost(opts);
    if(generated(snapshot.job.manifest)){
      // Type-only imports and reference directives must not open arbitrary files.
      const art=projectArt(directory,snapshot.job.manifest);
      for(const file of files)art.sources.set(file,ts.sys.readFile(path.resolve(directory,file)));
      await art.includeTypes();
      const libraries=[types,path.dirname(ts.getDefaultLibFilePath(opts)),
        path.dirname(createRequire(import.meta.url).resolve('csstype/package.json'))];
      const readable=declarationAccess(directory,art.sources.keys(),libraries);
      for(const method of ['fileExists','readFile','getSourceFile']){
        const original=host[method];
        host[method]=(name,...rest)=>readable(name)?original(name,...rest):method==='fileExists'?false:undefined;
      }
    }
    const program=ts.createProgram(roots,opts,host);
    const diagnostics=ts.getPreEmitDiagnostics(program);
    if (diagnostics.length) {
      const errors=diagnostics.slice(0,10).map(d=>{
        const line=d.file?.getLineAndCharacterOfPosition(d.start??0).line;
        return [d.file&&path.relative(directory,d.file.fileName),line!==undefined?line+1:null,
          ts.flattenDiagnosticMessageText(d.messageText,' ')].filter(Boolean).join(' · ');
      });
      throw Error('组件类型检查失败\n'+errors.join('\n'));
    }
  }
  return snapshot;
}
