import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {build} from 'esbuild';

export const root = path.resolve(import.meta.dirname,'..');
export const starter = path.resolve(root,'../starter');
export const read = file => JSON.parse(fs.readFileSync(file,'utf8'));
export const spec = read(path.join(starter,'remotion-agent-project.json'));
export const base = read(path.join(starter,'remotion-agent-refine.json'));
export const sha = bytes => createHash('sha256').update(bytes).digest('hex');

// Compile the original fixture's JSX without installing the legacy engine.
// Extract the actual sound function and inspect its Sequence/Audio props.
const adapter = {name:'starter-only',setup(b) {
  b.onLoad({filter:/\/art\.jsx$/},({path:file})=>{
    assert.equal(file,path.join(starter,'src/art.jsx'));
    const art = fs.readFileSync(file,'utf8').replace("import {AbsoluteFill, Img, staticFile} from 'remotion';",
      "const AbsoluteFill=({style})=><div style={{position:'absolute',inset:0,...style}}/>; const Img='img',staticFile=name=>'/'+name;");
    const stage = fs.readFileSync(path.join(starter,'src/Stage.jsx'),'utf8');
    const sound = stage.match(/^function AgentSfx\([\s\S]*?^}/m)?.[0];
    assert(sound,'Check the starter AgentSfx adapter');
    return {loader:'jsx',resolveDir:root,contents:art+
      "\nconst Sequence='sequence', Html5Audio='audio';\nexport "+sound};
  });
}};

export async function compile(entry,legacy=false) {
  const result = await build({absWorkingDir:root,entryPoints:[entry],bundle:true,format:'esm',
    write:false,metafile:true,jsx:'automatic',define:{'process.env.NODE_ENV':'"production"'},
    plugins:legacy?[adapter]:[],alias:{'remotion-studio-agent/timing':path.resolve(root,'../src/timing.mjs')}});
  const allowed = new Map([['react','19.3.1'],['react-dom','19.3.1'],['scheduler','0.28.0']]);
  const names = new Set();
  for (const input of Object.keys(result.metafile.inputs)) {
    const parts = input.replaceAll('\\','/').split('/');
    if (!parts.includes('node_modules')) continue;
    assert.equal(parts.lastIndexOf('node_modules'),0,input);
    assert(allowed.has(parts[1]),input);
    names.add(parts[1]);
  }
  const notices = [...names].sort().map(name=>{
    const dir = path.join(root,'node_modules',name);
    const pkg = read(path.join(dir,'package.json'));
    assert.equal(pkg.version,allowed.get(name));
    const license = fs.readFileSync(path.join(dir,'LICENSE'),'utf8');
    assert.equal(sha(license),'da6d3703ed11cbe42bd212c725957c98da23cbff1998c05fa4b3d976d1a58e93');
    return '/*! '+name+'@'+pkg.version+'\n'+license+'*/';
  });
  return result.outputFiles[0].text+'\n'+notices.join('\n');
}

export async function loadArt() {
  const code = await compile('src/art.tsx');
  return import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));
}
