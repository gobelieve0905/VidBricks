import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';

// Old packaged projects still carry test.<timestamp>.<nonce> or test.ci.<run>.<attempt>.
export function validTestTag(value){
  if(typeof value!=='string'||value.length>64)return false;
  if(/^test\.[a-z0-9]+(?:\.[a-z0-9]+){1,3}$/.test(value))return true;
  const match=/^test-p[1-9]\d*\.(\d{4})(\d{2})(\d{2})\.[a-f0-9]{7,40}$/.exec(value);
  if(!match)return false;
  const day=match.slice(1).join('-');
  const date=new Date(day+'T00:00:00Z');
  return Number.isFinite(date.valueOf())&&date.toISOString().startsWith(day);
}
export const displayVersion=({version,testTag})=>testTag?version+'-'+testTag:version;

// Only package-owned bytes. The editor bundle may contain private project art.
export function buildIdentity(runtime=import.meta.dirname){
  const parent=path.dirname(runtime);
  const {version,vidbricksTestTag:testTag}=JSON.parse(fs.readFileSync(path.join(parent,'package.json'),'utf8'));
  if(testTag!==undefined&&!validTestTag(testTag))throw Error('测试包标识无效');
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
    author:['video-sound.mjs','src/note-review.mjs','src/note-detail.mjs','../src/native-work-files.mjs','../src/design-review.mjs',
      '../src/agent-observe.mjs','../src/agent-workspace-view.mjs','../src/agent-copy.mjs','../src/agent-permissions.mjs','../src/agent-host.mjs',
      '../src/agent-profile.mjs','../src/agent-tool-registry.mjs','../src/changes.mjs','../src/files.mjs','selection-candidate.mjs','src/guard.mjs','src/rebuild.mjs','requirement-evidence.mjs','creation-verification.mjs',
      'creative-quality.mjs','src/creation-requirements.mjs','src/delivery-check.mjs','../src/author-watch.mjs','../src/author-history.mjs',
      '../src/layer-tools.mjs','../src/layer-api.mjs','../src/asset-analysis.mjs','../src/app-hub.mjs','../src/external-edits.mjs',
      'assistant.mjs','trial.mjs','generated-art.mjs','src/story.mjs','src/brief.mjs','creation-context.mjs','src/editor/creation.mjs',
      'src/editor/intent.mjs','src/editor/assistant.mjs','src/editor/assistant-references.mjs','src/editor/assistant-review.mjs',
      'creation-draft.mjs','creation-native.mjs','creation-layer.mjs','creation-diagnostics.mjs','chat-store.mjs','agent-review.mjs','observations.mjs','../src/author-tools.mjs','../src/author-workspace.mjs','../src/author-js.mjs','../src/author-native.mjs',
      'motion-requirements.mjs','resource-selection.mjs','../src/resource-trials.mjs','production-evidence.mjs','design-evidence.mjs','../src/task-media.mjs',
      'agent-scene.mjs','src/index.tsx','src/art.tsx','src/builtins.json','src/editor/ai-conversation.mjs',
      '../src/authoring-session.mjs','../src/scene-compute.mjs','../src/scene-patch.mjs',
      '../src/position-check.mjs','../src/native-tools.mjs','../src/production-transport.mjs','../src/mcp.mjs',
      '../src/live-production.mjs','../src/video-guide.mjs'],
    agents:['agent-turn.mjs','staged-sound.mjs','../src/agent-interactions.mjs','../src/agent-questions.mjs','src/editor/agent-timeline.mjs','src/editor/chat-queue.mjs','src/editor/forms.mjs','../src/studio-tools.mjs','../src/studio-task.mjs','../src/app-plugin.mjs','open-chats.mjs','src/editor/assistant-service.mjs','src/editor/agent-controls.mjs',
      'src/editor/ai-conversation.mjs','src/editor/chat-sidebar.mjs','../src/agents.mjs','../src/agent-sessions.mjs',
      '../src/agent-delivery.mjs','../src/agent-capabilities.mjs','src/turn-directives.mjs','../src/turn-context.mjs',
      '../src/agent-catalog.mjs','../src/agent-connection.mjs','../src/agent-progress.mjs','../src/agent-transport.mjs','../src/agent-pi.mjs','../src/pi-questionnaire.mjs','../src/pi-stream.mjs','../src/agent-codex.mjs',
      '../src/agent-claude.mjs','../src/agent-acp.mjs','../src/agent-channel.mjs','../src/agent-tool.mjs','../src/agent-task.mjs',
      '../src/agent-mcp.mjs','../src/agent-turn-loop.mjs','../src/agent-cli.mjs','../src/agent-draft.mjs','../src/agent-text.mjs','../src/agent-project.mjs','../src/agent-feedback.mjs','../src/frame-evidence.mjs','../src/skill-manifest.mjs'],
    skill:['../skills/vidbricks/references/assets.md','../skills/vidbricks/SKILL.md','../skills/vidbricks/references/workspace.md','../skills/vidbricks/references/authoring.md','../skills/vidbricks/references/workflow.md',
      '../skills/vidbricks/references/resource-selection.md','../skills/casual-game-creative-director/SKILL.md',
      '../skills/casual-game-creative-director/references/gameplay-design.md','../skills/casual-game-creative-director/references/quality-review.md','../src/video-guide.mjs']
  };
  for(const [name,files] of Object.entries(authoring)){
    for(const file of files){
      const target=path.join(runtime,file);
      if(!fs.lstatSync(target,{throwIfNoEntry:false})?.isFile())continue;
      digest.update(file).update(createHash('sha256').update(fs.readFileSync(target)).digest());
      if(!modules.includes(name))modules.push(name);
    }
  }
  return {source,version,...testTag?{testTag}:{},build:digest.digest('hex').slice(0,12),modules};
}

export function describeBuild(info,sequence){
  return 'VidBricks '+displayVersion(info)+' · '+info.source+' · '+info.build+' · p'+sequence+' · '+info.modules.join('/');
}
