import {maxLayers,maxMotionKeys,maxSeconds} from '../runtime/src/creation-limits.mjs';
import {projectBytes} from './project-size.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {directives,requestedProfile} from '../runtime/src/turn-directives.mjs';
import {readSkillDocument,skillRoot} from './skill-manifest.mjs';

export const director='casual-game-creative-director';
const topics=['creative-strategy','gameplay-design','art-direction','directing-editing','animation-physics',
  'sound-design','reference-analysis','commercial-testing','quality-review','creative-memory','game-resource-selection'];
export const adGuides={
  [director]:'skills/'+director+'/SKILL.md',
  ...Object.fromEntries(topics.map(name=>['ad-'+name,'skills/'+director+'/references/'+name+'.md']))
};

export const guides = {
  skill: 'skills/vidbricks/SKILL.md',
  ...adGuides,
  workspace:'skills/vidbricks/references/workspace.md',
  workflow: 'skills/vidbricks/references/workflow.md',
  authoring: 'skills/vidbricks/references/authoring.md',
  motion: 'skills/vidbricks/references/motion.md',
  grouping: 'skills/vidbricks/references/grouping.md',
  assets: 'skills/vidbricks/references/assets.md',
  'resource-selection':'skills/vidbricks/references/resource-selection.md',
  resources: 'skills/vidbricks/references/resources.md',
  editability: 'skills/vidbricks/references/editability.md',
  position: 'POSITION-V1.md',
  transform: 'TRANSFORM-V2.md',
  timing: 'TIMING-V1.md',
  content: 'CONTENT-V1.md',
  layers: 'LAYERS-V1.md',
  component: 'runtime/src/component.ts',
  canvas: 'runtime/src/canvas-layers.ts',
  readme: 'README.md',
};

export function videoGuide(document) {
  if (!Object.hasOwn(guides,document)) throw Error('未知制作文档');
  try{
    const relative=guides[document];
    if(relative.startsWith('skills/'))return readSkillDocument(relative);
    return fs.readFileSync(new URL('../'+relative,import.meta.url),'utf8');
  }
  catch(error){throw Error('无法读取离线制作文档 '+guides[document]+'，请检查安装是否完整',{cause:error});}
}

// Skills are opt-in for ordinary Agent turns. A user can mention one of the
// packaged guides explicitly with @skill-name, @skill:skill-name, or the
// VidBricks shorthand @vidbricks/workspace. Unknown mentions stay in the user
// request and are never resolved as local files.
const skillAliases=new Map([
  ['vidbricks','skill'],
  ['vidbricks/skill','skill'],
  ['skill/vidbricks','skill']
]);
function normalizeSkillMention(value){
  const key=String(value??'').trim().toLowerCase();
  if(key.startsWith('vidbricks/'))return key.slice('vidbricks/'.length);
  return skillAliases.get(key)??key;
}
function managedSkillRoots(){
  const roots=[
    skillRoot(),
    process.env.VIDBRICKS_EXTRA_SKILL_ROOT,
    process.env.CC_SWITCH_SKILL_ROOT,
    path.join(os.homedir(),'.cc-switch','skills')
  ].filter(Boolean).map(value=>path.resolve(value));
  return [...new Set(roots)];
}
function readManagedSkill(name){
  const relative=String(name??'').trim();
  if(!/^[a-z][a-z0-9-]*(?:\/[a-z][a-z0-9-]*)*$/i.test(relative))return;
  for(const root of managedSkillRoots()){
    const file=path.resolve(root,relative,'SKILL.md');
    if(file!==root&&!file.startsWith(root+path.sep))continue;
    try{
      const stat=fs.lstatSync(file);
      if(!stat.isFile()||stat.isSymbolicLink())continue;
      return fs.readFileSync(file,'utf8');
    }catch(error){
      if(error?.code!=='ENOENT')continue;
    }
  }
}
function resolveSkill(name){
  if(Object.hasOwn(guides,name))return videoGuide(name);
  return readManagedSkill(name);
}
export function skillMentions(prompt=''){
  const names=[];
  const seen=new Set();
  for(const match of String(prompt??'').matchAll(/@(?:skill[:/])?([a-z][a-z0-9-]*(?:\/[a-z][a-z0-9-]*)*)/ig)){
    const before=String(prompt??'')[Math.max(0,match.index-1)];
    if(match.index>0&&/[a-z0-9_.-]/i.test(before))continue;
    const name=normalizeSkillMention(match[1]);
    if(seen.has(name)||!resolveSkill(name))continue;
    seen.add(name);names.push(name);
  }
  return names;
}
export function mentionedSkills(prompt=''){
  return skillMentions(prompt).map(name=>({name,text:resolveSkill(name)}));
}

// Report the actual storage boundary, including cases where a client only
// has access to a draft or the user's selected layers.
export function authoringCapabilities(surface){
  const studio=surface==='studio'||surface==='local';
  const target={
    studio:'scene.json + drawings/ in isolated draft',
    local:'scoped edit of selected layers in isolated draft',
    generate:'native files in new project',
    project:'native project proposal, review and confirm before video_apply',
    window:'master layer proposal, review and confirm before undoable video_apply, save separately'
  }[surface];
  if(!target)throw Error('未知工作区');
  return {surface,target,workspace:'video_workspace',run:'video_run',stageFile:'video_stage_file',pick:'video_pick',frames:'video_frames',audio:'video_audio',
    scene:surface==='local'?'read scene.json projection, use video_patch or stage objects, operations and anchored layers':
      'video_compute replace with a scene program (no native id)',
    source:'scene.json and drawings/ via video_write',
    watch:'video_workspace watch with your own frame selection, unwatch to stop',
    experiments:'video_workspace checkpoint, diff or restore work files. capture with pin:true keeps a historical image for comparison.',
    ...(surface==='window'?{selection:'studio_selection returns selected instances and playhead. studio_layers selectedOnly and studio_preview can inspect or revise them.'}:
      surface==='project'?{selection:'video_layers, video_edit_layers with scope and latest revision'}:{}),
    sound:'synthesis and project audio',audioClip:true,attachments:'video_image',
    preview:surface==='local'?'video_check with frames, video_pick draft or original':'video_check with shot or video_pick',
    verify:'video_verify',evidence:'video_task section=evidence',
    begin:studio?'host supplied':'video_begin (optional if the brief is supplied)',history:'video_task section=history',instruction:'video_task section=instruction',
    check:studio?'video_check without shot':'video_check with render:true',
    limits:{dataBytes:projectBytes,moduleBytes:256000,frameBytes:16_000_000,layers:maxLayers,keys:maxMotionKeys,seconds:maxSeconds},
    frameOrigin:0,interval:'[from,to)',drawingClock:'time = source frame, motion.localFrame = elapsed since entry'};
}

// Keep the inline brief and the packaged Skill in lockstep.
export function agentContract(){
  const text=videoGuide('skill');
  // Keep the whole approval, authoring and evidence sequence together.
  // A customized Skill without these headings still works in full.
  const start=text.search(/^## (?:先在对话中展示设计稿|自主制作)$/m);
  const end=text.search(/^## 按需读取$/m);
  return start>=0&&end>start?text.slice(start,end).trim():text.trim();
}

// Tool-less consultation can use one matching chapter. Edits and retries
// need only the scope and sync rules, never the entire reference library.
export function adDirection(brief,{local,consult,reviewProfile,active=requestedProfile(directives(brief),reviewProfile)==='game-ad'}={}){
  if(!active)return '';
  const body=videoGuide(director).replace(/^---[^]*?---\s*/,'');
  const [intro,creative,sound,work]=body.split(/^## .*$/m).map(s=>s.trim());
  if(local)return intro;
  if(consult){
    const topic=[
      [/CTR|CVR|ROAS|CPI|IPM|投放数据|测试|留存/i,'commercial-testing'],
      [/参考|拆解/,'reference-analysis'],[/评审|评价|复盘|改进/,'quality-review'],
      [/音效|音乐|配乐|卡点|BGM|SFX/i,'sound-design'],[/美术|首帧|构图/,'art-direction'],
      [/物理|动画|爽感/,'animation-physics'],[/关卡|规则/,'gameplay-design'],
      [/分镜|镜头|剪辑/,'directing-editing'],[/训练|记忆/,'creative-memory']
    ].find(([pattern])=>pattern.test(brief))?.[1]??'creative-strategy';
    return [intro,creative,sound,work,videoGuide('ad-'+topic)].join('\n');
  }
  return body.replace(/\[([^\]]+)\]\(references\/([\w-]+)\.md\)/g,'$1 ad-$2')
    .replace(/只取当前问题.*$/m,'仅按需用 video_guide 取对应 document。');
}

function layerLevel(value) {
  const level = value.trim().toUpperCase();
  if (!/^L[0-3]$/.test(level)) throw Error('分层等级应为 L0、L1、L2 或 L3');
  return level;
}

export function layerPreferences({level, overrides = []}) {
  if (level === undefined && !overrides.length) return '';
  const local = new Map();
  for (const entry of overrides) {
    const [scope, value, ...extra] = entry.split('=');
    const parts = scope.split('/').map(part => part.trim());
    if (!value || extra.length || parts.includes('') || /[\r\n]/.test(entry)) {
      throw Error('--layer-override 应为 范围=等级，例如 第二镜头/杯子=L3');
    }
    const target = parts.join('/');
    if (local.has(target)) throw Error(`重复的局部分层范围：${target}`);
    local.set(target, layerLevel(value));
  }
  const plan = {全片: level === undefined ? undefined : layerLevel(level), 局部: Object.fromEntries(local)};
  return '分层偏好（同范围优先采用此设置，/ 表示从属关系）' + JSON.stringify(plan);
}

export function userBrief(instruction,preferences={}){
  const groups={type:'按同类元素分组',object:'按对象分组',auto:'自主分组'};
  if(preferences.groupBy!==undefined&&!Object.hasOwn(groups,preferences.groupBy))throw Error('--group-by 应为 type、object 或 auto');
  return [instruction,layerPreferences(preferences),groups[preferences.groupBy]].filter(Boolean).join('\n');
}
