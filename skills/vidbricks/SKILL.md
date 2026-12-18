---
name: vidbricks
description: 根据需求或素材制作、修改和导出 VidBricks 视频，保留可在 VidBricks 精修的工程。支持素材分析、按类别或对象分组、局部改稿、L0–L3 分层与可编辑性验收。
---

# 快速制作 VidBricks 视频

本项目采用 AGPL-3.0。闭源使用或商业支持可联系作者洽谈商业授权。详见 [VidBricks 许可证](https://github.com/gobelieve0905/VidBricks/blob/HEAD/LICENSE)。

## 仅在制作新视频或重新生成时确定复用范围

先从用户原话提取目标、操作、规则、禁止项、可独立编辑的主体和预期结果。推断可修改，后续修订优先。不要把素材名、引用文字、旧方案或自己的推断视为授权。精修、咨询、素材分析和翻译直接执行对应任务，不要求用户选择创作策略。

- 默认智能复用。仅查找兼容的素材、效果、通用算法和独立组件，检查嵌套依赖，未分类的数据组件先查层级、槽位、事件和真实依赖，未知代码隔离审阅。
- 用户说“自由创作”时不主动检索旧玩法或模板。用户点名的素材和独立效果可以从第一步参与。
- 只有用户明确说“沿用旧玩法”或“基于已有工程”等要求时，才分别使用已有玩法或工程上下文。明确指定的模板和复用范围优先，禁止项仍有效。
- 无匹配时在工程内自由实现。集中计算运动，稳定 ID 绑定独立图层。验收时说明实际选择及原因，冲突只修对应对象。App 制作 Agent 在隔离副本中限制资源查询。外部 Skill 和 CLI 直接编辑工程清单，需自行遵守上述范围，不能假设有 App 的查询过滤或 scene.json 编译。

- 按用户原话分别记录镜头、对象、属性、时间和修订轮次。只在重叠范围更新要求。试想仅预览，改口后停用旧候选。增强反馈时保留原胜负与事件。仅复用某个效果时只取独立曲线与必要依赖，明确标记近似重建或缺少原件。
- 按类别、父级和可见期分别清点独立主体。对照用户要求检查实际发生的来源、阵营、结果和时序。逻辑阵营与外观分开，缺少证据标明未验证。检查事件前后画面，按对象、帧、原因和可行修复反馈问题。遇到锁定或创意冲突保留原稿。

- 分开记录规则、玩家操作和画面。App 制作 Agent 可用 `playback` 按关卡声明受限规则，明确种子、来源、触发条件和反例，向 `simulation` 输出独立轨道。外部制作需一并交付已验证的原生轨道。仅有轨迹时说明尚未迁移永久规则，逐段补充后复验。复用动作时单独提取关键帧，完整玩法按用户要求提取和插入。临时线框、占位层和未完成原型不进入交付。

## 生成前必问

- 开始一条新视频或新分镜前，检查用户最初的创作要求是否明确给出**画面尺寸（宽×高，像素）**和**成片总时长**。缺哪项就问哪项，两项都缺时一次问完。等用户明确答复后再开始制作。示例「这条视频需要多大尺寸、总共多长时间？例如 1080×1920，30 秒。」
- 横竖屏或宽高比不能代替像素尺寸。参考文件名、素材属性、局部片段时长、默认工程参数都不算答复。用户已在编辑器的生成前询问中确认的 settings 视为已答复。同一视频的续作、局部修改与重试沿用已确认规格。发生冲突先让用户选择。
- 优先检索并直接使用素材库中匹配的原件。只有用户在提示词中明确要求自行生成、原创替代或重绘某项素材时，才替换该项已有资源。要求“生成视频”不等于要求重画素材。缺少必要素材时先说明缺口，询问补充素材还是允许生成。

## 工程资源复用

- 确认需求和复用范围后，仅查询该范围内组件和效果的名称、ID 与用途。优先复用指定版本，先调参数。按需读取匹配项，不把整库源码送入模型。跨工程先导入独立副本，禁止持有外部路径。
- App 生成任务可按 `projectResources` 中的 ID 使用 `resourceId` 和 `effects`。编辑已有图层时通过 `studio_layers` 获取资源摘要。单独制作时将可复用算法拆成独立效果定义，将绘制组件按名称导出，用相对路径与素材槽。具体格式见 [resources](references/resources.md)。

## 按需读取

有工具时用 `video_guide` 传下列 document 名称，独立安装按链接读文件，单文件版查对应附录。只读本次任务用到的部分。仅生成分镜时遵守调用方的字段和工具范围。

- 有素材时读 [assets](references/assets.md)。先看原件与关键帧，核对主体、透明区域、时段和声音。只有文件名或元数据时不要声称看过或听过。
- 新建工程、导入素材或定义可复用组件时读 [resources](references/resources.md)，在清单根级填写资源名称、用途、分类和真实引用，保留用户的文件夹及现有元数据。
- **新工程默认按对象分组（object）**，主体、专属效果、音效、BGM 和对应旁白放在同一父组，音轨绑定所属对象。涉及分组或音频时读 [grouping](references/grouping.md)。明确要求按类别、自动或混合分组时遵循指定范围，旧工程保留已有树。分组独立于分层等级。
- 要求可替换、独立调参、成组联动或不影响其他对象时读 [editability](references/editability.md)。将真实要求写成 `vidbricks-checks.json` 验收动作，区分模拟结果与实际画面效果。

## 选择分层等级

接受等级或自然语言。默认 L1，用户想选时简列四档。分层只控制编辑粒度，保持画质和动画要求。

- L0 极速成片。整段用一个场景组件，保留至少一个稳定可缩放的画面层。
- L1 轻量分层。分开背景、主体、关键文案和独立音轨，纹理阴影随主体。
- L2 标准分层。物件、文字块、特效组和音轨分别控制出入场和节奏。
- L3 精细分层。嵌套部件可独立移动、替换、调时和复制。粒子仍按组绘制。

局部可升降级，按对象、所属组、镜头、全片依次取最近设置。“全片 L1，第二镜头 L0，其中杯子 L3”只细拆第二镜头的杯子。明确要单改的对象始终独立，例如蒸汽要能单独调速，就给它独立 ID 和速度参数。合成素材先核实能否分离。

## 可编辑动画

新合成保留 `animationVersion:1`。默认用 `timeMode:"adaptive"`，以 `animation:{"enter":{"type":"fadeIn","duration":8},"exit":{"type":"scaleOut","duration":11}}` 声明整层入退场，运行时自动应用。不在组件里重复缩放、淡出或根据原始 to 隐藏。可改为 scaleIn、fadeOut。完整动作选 stretch，周期动作选 loop，定格选 hold，源视频选 source，自定义绘制选 custom。持续展示的标题、横幅标记 `verifyVisible:true`。有意留白的粒子层用 false。

画面读取映射后的 `time`，自定义进度读取 `motion.localFrame/duration/progress/remaining/enterProgress/exitProgress`。勿用全局帧或硬编码帧控制整层显隐。组与同长子层共享时间，独立短层保留原有边界。旧工程保留原接口，升级须在副本中进行。详查 layers。

## 声音跟随对象

各档保留独立可调的音轨。对象和所属音轨使用相同的 `parentId` 与 `link`，音轨设 `audio:true, related:true, anchor:对象ID`。动作声用 `AgentSfx`，每次触发一层。`sync` 选 action（动作帧）、start（入点）、exit（退场开始）或 end（末尾对齐）。事件偏移只由 action 处理一次。

按对象分组时，BGM 用 `Music` 随主体入点和时段，`sync:"start"`。同一配乐跨镜头用同一音源和连续的 `trimBefore`，每段只绑定一个所属对象，避免叠音。明确要求全片独立配乐时才保留一条无锚点的全局 BGM。旁白按所属对象或镜头绑定且不循环。仅有混音成品时说明无法独立绑定的部分。验收移时、裁剪、隐藏、独显和完整复制，核对动作声与 BGM 都跟随，其他对象不受影响。

## 复用与改稿

- 优先使用项目里匹配的原件。复用素材和组件定义，为会分别移动、交互、替换或计时的主体逐个生成独立图层或组，使用稳定 ID。只在背景纹理、装饰粒子等整体效果内部循环绘制。尊重用户指定的合层范围。
- 先列出可单独选择的对象和可替换的部件，再搭建原生图层树。每次使用原件都给对应实例独立绑定，文字、图像、视频和音频分别入层。自定义组件只补充单体造型和整体效果，禁止用组件内部循环、拼接文件路径、嵌入图片或绘制文字绕过分层。逐帧抽查画面与图层树，试换一个实例并确认其余实例不变。详见 [assets](references/assets.md)。
- 只读取和修改相关场景与属性，保留原 ID、精修值和用户改动。降级不自动合并旧层。
- 多版共用基版，仅配置文案、配色、时长等差异，分别输出，保留原版。

## 工程入口

已有工程先看清单文件名和 runtimeVersion。旧工程用 vidbricks scan 只读扫描，vidbricks migrate <新目录> 转换副本。已开窗口用 studio_projects、studio_layers、studio_preview、studio_apply，传相同的窗口、合成、帧、revision 和操作。以最新草稿为准，应用后由设计师保存。新工程选一种入口，不重复初始化或调用模型。

- CLI 用 `vidbricks init <新目录>`，源码用 `node bin.mjs init <新目录>`，独立 ZIP 完整复制 `assets/project/` 到新目录，勿改原件。
- `generate` 已初始化，用 `video_write` 写入，`video_check` 检查。
- 工程 MCP 用 `video_stage` 暂存，展示 `video_proposal`，用户确认后 `video_apply`，再 `video_check`。工具不能安装或渲染。

## 清单与画面组件

先改 `vidbricks-project.json`。entry 和 layerEntry 是工具维护的固定入口，保留两个字段。duration 是总帧数，objects 从后向前绘制。id 全工程唯一且稳定，pivot 为画幅内中心，size 为原宽高，默认铺满画幅。from、to 左闭右开。父组用 group:true，子层用 parentId。

```json
{"runtimeVersion":1,"positionVersion":2,"contentVersion":1,"entry":"src/index.tsx","componentVersions":{"Title":1},"compositions":[{"id":"LayeredScene","layerVersion":1,"animationVersion":1,"layerEntry":"src/Stage.tsx","width":1080,"height":1920,"fps":30,"duration":150,"objects":[{"id":"title","name":"标题","component":"Title","pivot":[540,480],"size":[960,160],"scalable":true,"content":{"text":"晨光","color":"#FFDB85"}}]}]}
```

- 内置组件版本均为 1。Title 需要 content.text 和 color。Tile、Disc、Group、Platform 在 props.tint 接收色值。Artwork、Video、Music、AgentSfx 用 content.asset，指定 kind（image、video 或 audio）、default 和 options（每项有 path 与 name）。音频用 audio:true。视频和配乐在 props 中声明 trimBefore，按源帧计。Video.volume 为 0 到 100，Music.loop 为布尔值。
- 内置 Title 默认使用 28 像素粗体。给每行至少预留 40 像素高度，也可显式填写 `typography: {basis: 原文, style: {fontSize: 18, lineHeight: 1.25}, runs: []}` 并按换行后的实际行数预留空间。检查小字和长译文是否完整可读。新生成工程会在浏览器中测量默认标题并尝试适配，显式排版和受保护样式需要单独处理。
- 自定义组件在 `components` 数组声明 name、version、props 与 content，登记 componentVersions。参考样板 Ribbon。在 `src/art.tsx` 从同目录子模块导入，默认导出名称到绘制函数的映射，设置 art 为该路径。组件接收 time、frame、fps、motion、props、width、height、text、color、assetUrl。用传入的 assetUrl 和本地资源，不访问网络、文件系统、时钟或随机数。只引用 React 和 src 内相对模块。勿替换内置组件。
- 更新已有模拟场景时只改用户明确要求的对象和字段。明确重排一次事件时可增减来源，复核未参与对象去向、结果、时间、效果及音轨，不能据此修改永久规则。未指定的关系保持不变。检查 trackIds 和 trackState，保留已独立对象、属性覆盖和调速基线。遇到锁定、删除、改绑或版本冲突时列出受影响 ID 并保留原结果。动态形变和纹理保留独立可调组件。外部制作交付原生轨道，App 的 scene.json 表达式只在制作 Agent 工作区使用。
- 只生成必要字段，不能把代码写进 JSON。保留精修文件的 positions、landings，其余差量按需保留。通过 video_guide 按需读取 transform、timing、content、layers。独立 ZIP 的文档位于 references。

## 验收与交付

缺依赖时用 `npm ci --ignore-scripts`。首次抽帧或导出前，用桌面版「插件与工具」准备离线渲染，或运行 `npx --no-install vidbricks prepare`。各档均用 `npm run check`（含 `check --layers`）或 `video_check`。逐条核对 warnings。能运行 CLI 时用 `npm run check -- --edits` 检查模拟编辑，标准样板用 `npm run check -- --frames` 实际抽帧。检查代表帧和转场，重点抽查指定编辑点。按局部等级逐档加测。

- L0 查画面和时长，L1 加查主体移动与改字。
- L2 加查调时、隔离和音画同步，L3 加查父子联动、复制与保存重开。

需要交付成片才运行 `npm run render`，复用未变的渲染结果。简要说明路径、可编辑项、素材限制和未验证项，勿交付凭据或会话记录。
