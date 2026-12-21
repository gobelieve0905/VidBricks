import {adDirection,layerPreferences,videoGuide} from '../../src/video-guide.mjs';
import {allowReuse,reuseHint} from '../../runtime/resource-plan.mjs';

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
