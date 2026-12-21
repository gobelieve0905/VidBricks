import {videoGuide} from '../../../src/video-guide.mjs';
import {reviewContract} from '../../../runtime/creative-quality.mjs';

export function authorPrompt({options,prior,previous,resumed,correction,images}){
  const {brief,id,settings,files,intent,casualAd,expectedSubjects}=options;
  const material=f=>({path:f.path,kind:f.kind,required:f.required,reference:f.reference,role:f.role,image:f.image});
  const task={brief,id,settings,originals:files.filter(f=>f.reference||f.required).map(material),
    attachments:images.length,files:files.length,currentFrame:prior.currentFrame,expectedSubjects,
    strategy:intent.strategy,prohibited:intent.user.prohibited,previous:previous?'scene.json':undefined,conversation:prior.conversation,
    previousRequest:previous?.prompt,feedback:correction||resumed?.interruption};
  // A small inventory fits inline. Large libraries remain completely
  // addressable in video_task without prioritising a hand-picked subset.
  const inventory=files.map(material);
  if(Buffer.byteLength(JSON.stringify(inventory))<=16384)task.inventory=inventory;
  return [
    videoGuide('skill'),
    '当前为 VidBricks 隔离工作稿。任务已绑定。制作方法、选材、工具顺序、检查位置与修改范围由你根据用户要求决定。可使用 video_guide 查阅其他章节。用户要求中的排除项与锁定编辑必须保留。',
    'video_task 的 section 可选 assets、instruction、history、layers、evidence。需要的原件与任意帧可随时重读。缩略图仅供定位。请对照原件与成片确认具体外形、比例、动作、层级和片尾是否符合原话。',
    'video_workspace 管理会话脚本、分析、预览和中间文件，video_run 可运行独立脚本并按需读取原件，video_stage_file 可将生成的场景或组件提交工作稿。运行能力与用法见 video_workspace({action:"status"}) 和 video_guide({document:"workspace"})。',
    '声音设计遵循用户要求。可自行编写声轨，soundtrack:"authored" 保留自主设计，soundtrack:"auto" 可选用自动补声。',
    'scene.json 顶层为 {"objects":[...]}，素材层用 kind 和 path，参考视频仅作分析时无需放入画面。工程清单由宿主生成。交付可用 video_write 写入 scene.json 和可选的 drawings/ 组件，或通过 video_compute、video_patch、video_append 直接制作。可在同一次会话内自由迭代，video_verify 返回客观检查、画面和版本。完成时保留工作稿并向用户说明结果与未完成项。',
    '技术抽检与用户要求分开。video_verify 的 validation.requirements 列出当前待核事项，可自由选择实验和修改方法。玩法可用 review.evidence.gameplay 的 frames、finding、pass 和可选 ids 指明实际操作对象和变化，只引用当前版本已观察的成片帧。',
    casualAd&&'本任务为休闲游戏广告。通过 video_guide 读取 casual-game-creative-director。核对实际画面后给 video_verify 传 review 对象，包含上次整片检查的 revision、pass、issues。'+reviewContract,
    JSON.stringify(task)
  ].filter(Boolean).join('\n\n');
}
