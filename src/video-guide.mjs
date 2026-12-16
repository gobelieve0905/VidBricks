import fs from 'node:fs';

export const guides = {
  skill: 'skills/remotion-studio-refinement/SKILL.md',
  position: 'POSITION-V1.md',
  transform: 'TRANSFORM-V2.md',
  timing: 'TIMING-V1.md',
  content: 'CONTENT-V1.md',
  layers: 'LAYERS-V1.md',
  readme: 'README.md',
};

export function videoGuide(document) {
  if (!Object.hasOwn(guides,document)) throw Error('未知制作文档');
  return fs.readFileSync(new URL('../'+guides[document],import.meta.url),'utf8');
}

export function generationPrompt(instruction) {
  return [
    '你正在 generate 的新工程内。保留 src/index.jsx 和 src/Stage.jsx。已有依赖声明、脚本、精修文件和 vendor。直接用 video_write 替换 remotion-agent-project.json 和 src/art.jsx，按需添加文件。保留 Remotion、React 和本地插件依赖，勿添加生命周期脚本、凭据或本机绝对路径。不要虚构素材。仅在需要时使用 video_list、video_read、video_guide。用 video_check 检查并修正错误。当前工具不能执行命令或渲染，安装由外层 CLI 处理。',
    videoGuide('skill'),
    '用户需求：\n'+instruction,
  ].join('\n\n');
}
