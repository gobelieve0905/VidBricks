import fs from 'node:fs';

export const guides = {
  skill: 'skills/vidbricks/SKILL.md',
  workflow: 'skills/vidbricks/references/workflow.md',
  authoring: 'skills/vidbricks/references/authoring.md',
  motion: 'skills/vidbricks/references/motion.md',
  grouping: 'skills/vidbricks/references/grouping.md',
  assets: 'skills/vidbricks/references/assets.md',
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
  return [
    '当前为 generate 新工程。用 video_write 修改清单，按需增加 src 下的 TSX 画面组件。保留入口、Stage、依赖、脚本、精修文件和 vendor。勿添加生命周期脚本、凭据或本机绝对路径，勿虚构素材。仅按需用 video_list、video_assets、video_read、video_guide。新合成必须保留 animationVersion:1。按需使用声明式动画或 TSX、Canvas。持续可见的关键层标记 verifyVisible:true。用 video_check 检查结构，技术问题修复后复测，审美建议由用户决定。工具不能执行命令或渲染，由 CLI 安装依赖。入口是运行时内置别名，工程无需创建 index 或 Stage。',
    videoGuide('skill'),
    layerPreferences(preferences),
    preferences.groupBy?'全片分组偏好（局部明确要求优先）'+groups.get(preferences.groupBy):
      '用户未指定分组时，默认'+groups.get('object')+'。',
    '用户需求：\n'+instruction,
  ].filter(Boolean).join('\n\n');
}
