import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';

// Only package-owned bytes. The editor bundle may contain private project art.
export function buildIdentity(runtime=import.meta.dirname){
  const parent=path.dirname(runtime);
  const version=JSON.parse(fs.readFileSync(path.join(parent,'package.json'),'utf8')).version;
  if(!/^\d+\.\d+\.\d+(?:[-+][a-zA-Z0-9.+-]+)?$/.test(version))throw Error('版本号无效');
  const source=path.basename(parent)==='agent'?'desktop':
    path.basename(path.dirname(parent))==='node_modules'?'npm':
    fs.existsSync(path.join(parent,'.git'))?'source':'package';
  const digest=createHash('sha256');
  const modules=[];
  for(const [name,file] of Object.entries({host:'editor.mjs',editor:'src/editor/index.mjs',notes:'src/editor/notes.mjs',
    history:'src/editor/version-panel.mjs',store:'version-store.mjs',usage:'../src/model-usage.mjs'})){
    const target=path.join(runtime,file);
    if(!fs.lstatSync(target,{throwIfNoEntry:false})?.isFile())continue;
    digest.update(name).update(fs.readFileSync(target));modules.push(name);
  }
  // Two installs can have identical editor bytes and different production
  // tools. Hash only bundled code and documents, never project directories.
  const authoring={
    author:['assistant.mjs','author-session.mjs','studio-agent.mjs','creation-context.mjs','src/editor/creation.mjs',
      'creation-draft.mjs','creation-native.mjs','creation-layer.mjs','creation-diagnostics.mjs','pi-history.mjs','agent-review.mjs','observations.mjs','../src/author-tools.mjs','../src/author-workspace.mjs','../src/author-js.mjs','../src/author-native.mjs',
      'agent-scene.mjs','src/index.tsx','src/art.tsx','src/builtins.json','src/editor/ai-conversation.mjs',
      '../src/authoring-session.mjs','../src/scene-compute.mjs','../src/scene-patch.mjs',
      '../src/position-check.mjs','../src/native-tools.mjs','../src/production-transport.mjs','../src/mcp.mjs',
      '../src/generation-tools.mjs','../src/studio-generation-tools.mjs','../src/live-production.mjs'],
    pi:['../src/pi.mjs','../src/pi-stream.mjs','../src/agent-wire.mjs','../src/media-context.mjs','../src/agent-feedback.mjs'],
    skill:['../skills/vidbricks/SKILL.md','../skills/vidbricks/references/workspace.md','../skills/vidbricks/references/authoring.md','../skills/vidbricks/references/workflow.md',
      '../skills/casual-game-creative-director/SKILL.md','../src/video-guide.mjs']
  };
  for(const [name,files] of Object.entries(authoring)){
    for(const file of files){
      const target=path.join(runtime,file);
      if(!fs.lstatSync(target,{throwIfNoEntry:false})?.isFile())continue;
      digest.update(file).update(createHash('sha256').update(fs.readFileSync(target)).digest());
      if(!modules.includes(name))modules.push(name);
    }
  }
  return {source,version,build:digest.digest('hex').slice(0,12),modules};
}

export function describeBuild(info,sequence){
  return 'VidBricks '+info.version+' · '+info.source+' · '+info.build+' · p'+sequence+' · '+info.modules.join('/');
}
