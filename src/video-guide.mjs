import {maxLayers,maxMotionKeys,maxSeconds} from '../runtime/src/creation-limits.mjs';
import {projectBytes} from './project-size.mjs';
import {allowReuse,reuseHint} from '../runtime/resource-plan.mjs';
import fs from 'node:fs';
import {casualAd} from '../runtime/src/game-creative.mjs';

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
  try{return fs.readFileSync(new URL('../'+guides[document],import.meta.url),'utf8');}
  catch(error){throw Error('无法读取离线制作文档 '+guides[document]+'，请检查安装是否完整',{cause:error});}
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
    scene:'video_compute replace with a scene program (no native id)',
    source:surface==='local'?'scoped drawings':'scene.json and drawings/ via video_write',
    sound:'synthesis and project audio',audioClip:true,attachments:'video_image',
    preview:'video_check with shot or video_pick',
    verify:'video_verify',evidence:'video_task section=evidence',
    begin:studio?'host supplied':'video_begin',history:'video_task section=history',instruction:'video_task section=instruction',
    check:studio?'video_check without shot':'video_check with render:true',
    limits:{dataBytes:projectBytes,moduleBytes:256000,framePage:12,layers:maxLayers,keys:maxMotionKeys,seconds:maxSeconds},
    frameOrigin:0,interval:'[from,to)',drawingClock:'time = source frame, motion.localFrame = elapsed since entry'};
}

// Keep the inline brief and the packaged Skill in lockstep.
export function agentContract(){
  return videoGuide('skill').split('## 自主制作')[1].split('## ')[0].trim();
}

// Tool-less consultation can use one matching chapter. Edits and retries
// need only the scope and sync rules, never the entire reference library.
export function adDirection(brief,{conversation,local,consult,active=casualAd(brief,conversation)}={}){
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

function layerPreferences({level, overrides = []}) {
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

export function generationPrompt(instruction, preferences = {}) {
  const groups=new Map([['type','按同类元素分组'],['object','按对象分组，专属效果和动作音效随主体，全局配乐独立'],['auto','结合现有结构和操作意图分组']]);
  if(preferences.groupBy!==undefined&&!groups.has(preferences.groupBy))throw Error('--group-by 应为 type、object 或 auto');
  const direction=adDirection(instruction);
  return [
    '当前为 generate 新工程。用 video_begin 绑定本次用户要求，按需用 video_write 写 drawings/ 与 scene.json 或修改清单和 src 下的 TSX 画面组件。保留入口、Stage、依赖、脚本、精修文件和 vendor。勿添加生命周期脚本、凭据或本机绝对路径，勿虚构素材。仅按需用 video_list、video_assets、video_read、video_guide。新合成必须保留 animationVersion:1。按需使用声明式动画或 TSX、Canvas。持续可见的关键层标记 verifyVisible:true。用 video_check 检查结构，技术问题修复后复测，审美建议由用户决定。用 video_check({render:true}) 检查实际输出。工具不能执行系统命令，由 CLI 安装依赖。入口是运行时内置别名，工程无需创建 index 或 Stage。',
    videoGuide('skill'),
    direction,
    allowReuse(instruction)?reuseHint.replace('合成顶层','compositions[] 顶层'):'',
    direction?'CLI 生成时在 timing.events 标出关键动作的 base 帧，已有音效用 role:sfx。自主安排声音，只有需要自动补声时设 soundtrack:"auto"，勿虚构路径。':'',
    layerPreferences(preferences),
    preferences.groupBy?'全片分组偏好（局部明确要求优先）'+groups.get(preferences.groupBy):
      '用户未指定分组时，默认'+groups.get('object')+'。',
    '用户需求：\n'+instruction,
  ].filter(Boolean).join('\n\n');
}
