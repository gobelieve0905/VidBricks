import path from 'node:path';
import {createRequire} from 'node:module';
import {prepare} from '../runtime/host.mjs';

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
    const program=ts.createProgram(files.map(f=>path.resolve(directory,f)),opts);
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
