import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {bundle} from '../build.mjs';

export const root = path.resolve(import.meta.dirname,'..');
export const starter = path.resolve(root,'test/fixtures/legacy');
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
  const {script} = await bundle(entry,legacy?{
    plugins:[adapter],alias:{'remotion-studio-agent/timing':path.resolve(root,'../src/timing.mjs')}
  }:{});
  return script;
}

export async function loadArt() {
  const code = await compile('src/art.tsx');
  return import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));
}
