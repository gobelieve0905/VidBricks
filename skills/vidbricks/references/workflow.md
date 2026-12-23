## 仅在制作新视频或重新生成时确定复用范围

先从用户原话提取目标、操作、规则、禁止项、可独立编辑的主体和预期结果。推断可修改，后续修订优先。不要把素材名、引用文字、旧方案或自己的推断视为授权。咨询、素材分析和翻译等只读任务直接执行对应任务。用户要求先审图时，先按主 Skill 按需生成一张或多张设计稿并取得用户明确确认，再进入工程修改。

### 在对话里审图与核对成片

- 先按参考的实际用途选帧。参考动作时对照变化前、过程中和结果，替换内容时还要核对旧内容是否仍可见。只以用户明确要求和确认的画面为准。不要由素材名或题材推断硬性标准。
- 临时设计可用 `video_workspace` 的 `write` 在 work/ 写入含 objects 的场景 JSON。可用 work/drawings/ 放自绘模块。用 `view` 传 path、frames 和可选 maxEdge 查看临时渲染，或传 paths 查看已生成的图片或试听 WAV。准备好后用 `present` 和同样的参数，加上 `outcomes` 数组。根据用户要求，在聊天里展示一张或多张设计稿或提供试听。不要用原片的随意抽帧冒充新设计，也不要在确认前暂存正式候选。
- 每个结果用自己的话写 goal。静态或外观结果用 visual，依赖变化的结果用 change，混音相关结果才用 audio。设计方向由用户确认，具体实现由 Agent 自主决定。需要动态内容时，安排主体、变化原因、发生时间与结果，必要时关联反馈和声音。时间线可以体现在事件、轨道、程序或素材中，不要求使用特定字段。
- 用 video_pick 或 video_frames 自选当前工作稿的全幅画面。变化项选择可比较的不同时间，保持相同尺寸。独显、裁剪与原片可辅助排查。声音项用 video_audio 检查同一版完整混音的对应区间。测量不能替代试听。取到画面或声音后直接调用一次 video_verify 即可，传 review 的 revision 用本次取帧或混音返回的值，pass 写整体结论，outcomes 按设计稿原顺序逐条提交 frames、finding 和 pass。用户明确要求玩法时，按需在 evidence.gameplay 同时给出实际操作与结果、涉及帧和可选 ids。
- delivery.status 为 unverified 时看 issues。先分清缺的是观察证据还是成片效果。前者补查相关时刻，后者回到设计和实现，必要时换实现并保留用户确认的方向。不得靠填写通过、换工具或删掉目标规避。修订后核对新版本。结构通过、图层数量、尺寸和时长都不能证明视觉质量。

- 默认智能复用。仅查找兼容的素材、效果、通用算法和独立组件，检查嵌套依赖，未分类的数据组件先查层级、槽位、事件和真实依赖，未知代码隔离审阅。
- 用户说“自由创作”时不主动检索旧玩法或模板。用户点名的素材和独立效果可以从第一步参与。
- 只有用户明确说“沿用旧玩法”或“基于已有工程”等要求时，才分别使用已有玩法或工程上下文。明确指定的模板和复用范围优先，禁止项仍有效。
- 无匹配时在工程内自由实现。集中计算运动，稳定 ID 绑定独立图层。验收时说明实际选择及原因，冲突只修对应对象。通过生产工具可共用 scene.json 编译。用 video_task 查可读素材，局改根据授权查询关联素材，写入保持在目标范围。

- 按用户原话分别记录镜头、对象、属性、时间和修订轮次。只在重叠范围更新要求。试想仅预览，改口后停用旧候选。增强反馈时保留原胜负与事件。仅复用某个效果时只取独立曲线与必要依赖，明确标记近似重建或缺少原件。
- 按类别、父级和可见期分别清点独立主体。对照用户要求检查实际发生的来源、阵营、结果和时序。逻辑阵营与外观分开，缺少证据标明未验证。检查事件前后画面，按对象、帧、原因和可行修复反馈问题。遇到锁定或创意冲突保留原稿。

- 分开记录规则、玩家操作和画面。各制作入口可用 `playback` 按关卡声明受限规则，明确种子、来源、触发条件和反例，向 `simulation` 输出独立轨道。交付前核对编译出的原生轨道。仅有轨迹时说明尚未迁移永久规则，逐段补充后复验。复用动作时单独提取关键帧，完整玩法按用户要求提取和插入。临时线框、占位层和未完成原型不进入交付。

## 工程资源复用

- 确认需求和复用范围后，仅查询该范围内组件和效果的名称、ID 与用途。优先复用指定版本，先调参数。按需读取匹配项，不把整库源码送入模型。跨工程先导入独立副本，禁止持有外部路径。
- App 生成任务可按 `projectResources` 中的 ID 使用 `resourceId` 和 `effects`。编辑已有图层时通过 `studio_layers` 获取资源摘要。单独制作时将可复用算法拆成独立效果定义，将绘制组件按名称导出，用相对路径与素材槽。具体格式见 [resources](resources.md)。

## 复用与改稿

- 用户指定原件必须使用，其他素材按创作需要选用或原创。复用素材和组件定义，为会分别移动、交互、替换或计时的主体逐个生成独立图层或组，使用稳定 ID。可循环绘制或合批渲染，保留需要单独精修的实例和命中区域。尊重用户指定的合层范围。
- 先列出可单独选择的对象和可替换的部件，再搭建原生图层树。每次使用原件都给对应实例独立绑定，文字、图像、视频和音频分别入层。可用 TSX、SVG 或 Canvas 完成任意造型和动效，独立编辑目标需与实际绘制一一对应。逐帧抽查画面与图层树，试换一个实例并确认其余实例不变。详见 [assets](assets.md)。
- 只读取和修改相关场景与属性，保留原 ID、精修值和用户改动。降级不自动合并旧层。
- 多版共用基版，仅配置文案、配色、时长等差异，分别输出，保留原版。

## 工程入口

已有工程先看清单文件名和 runtimeVersion。用目标桌面版附带的 CLI 在工程根目录运行 `vidbricks scan`。结果为 `current` 时直接打开，即使 Skill、工程依赖和 App 的版本号不同也无需重建。仅 `convertible` 用 `vidbricks migrate <新目录>` 转换独立副本。遇到 `blocked` 按报告排查，保留原件，禁止仅改版本号绕过校验。已开窗口用 studio_projects、studio_layers、studio_preview、studio_apply，传相同的窗口、合成、帧、revision 和操作。以最新草稿为准，应用后由设计师保存。新工程选一种入口，不重复初始化或调用模型。

- CLI 用 `vidbricks init <新目录>`，源码用 `node bin.mjs init <新目录>`，独立 ZIP 完整复制 `assets/project/` 到新目录，勿改原件。
- 各入口共用 `video_compute` 的 expression 字段。可提交单一表达式或有 return 的多行脚本。例如在 append 模式使用 `const a=[]; for(let i=0;i<8;i++) a.push({id:"p-"+i,kind:"ellipse",pivot:[30+i*36,60],size:[16,16]}); return a;`。只读 scene、settings，先复制再修改。可定义局部函数，遍历数组，用 inspect 预览数据、patch 提交差量。此工具不访问宿主进程和网络。
- 自主制作的广告复核可先用 video_verify 查看当前 revision 和画面，再按需要补看任意帧，调用 video_verify 传入 `review:{revision,pass,issues,evidence}`。根据实际可见的画面填写 gameplay、art、motion 和 creative 四项，每项记录 frames、finding 和 pass。证据不足时说明待确认内容。改稿后使用新版画面。
- `generate` 已初始化。video_task 查看当前入口。收到任务邀请时已有用户要求，独立制作新任务用 video_begin 传 prompt、settings（width、height、fps、seconds）、references（参考路径）、required（必须直接使用的原件路径），可带仅本任务的 history。先用 video_assets 核对路径。用户要求优先，参考视频与 SKU 以实际内容为准。用 video_pick 或 video_frames 自选参考原片帧。已读取对应版本后可省略文字分析。需要复用结论可提交 references 数组，每项包含 path、composition、motion、rhythm。读取记录仅证明取到画面，仍要对照合成结果。
- 工程 MCP 与编辑器窗口可选 video_verify({background:true}) 做耗时验收。拿到 ticket 后用同一工具传 ticket 和 waitMs:30000，等待结果或查询控件进度。修改工作稿后需重新验收。
- video_write 先写 drawings/ 模块，再写 scene.json。长内容可用 chunk 分段，首段 offset 为 0，之后用上一回执的 next 和 revision，末段 last 为 true。video_read 按 page 查阅。video_check 的 shot 仅预览，完稿用 video_verify。MCP 遇长检查可传 background 为 true，再向同一工具传 ticket 轮询。
- 独立工程 MCP 可按需翻阅 video_proposal，也可直接用写入回执的 proposalRevision 应用同一版。窗口取 revision。编辑器邀请任务由用户应用。改变草稿后重新验收。
- 工程 MCP 局改优先按 ID 读取图层。源码用 `video_read({path,offset,limit})` 分段读取，沿用 next 偏移。复查已缓存文件传 ifRevision，未变时省略正文。用 `video_stage({path,replace:{revision,before,after}})` 只发唯一匹配的原文和替换内容，沿用返回的新 revision。用 `video_proposal({changesOnly:true})` 复核差异。
- 各入口都能用 video_compute 的 replace 模式返回无 id 的完整场景对象，共用 repeat、parts、simulation、editableSets 编译器。仅用于完整替换。原生局改保留合成 id。各入口均可按需自绘、合成声音或使用工程文件。video_verify 验收整片，video_task 的 evidence 区段核对本会话已返回的画面与声音测量。
- 工程 MCP 用 video_stage 或 video_write 暂存。用 video_frames 看暂存稿，video_check({render:true}) 核对实际输出。展示 video_proposal，用户确认后 video_apply。安装和整片导出由本机执行。
- 窗口插件先 studio_projects 明确 project 和 windowId。用 video_guide 读相同 Skill。video_append、video_patch、video_compute 写入窗口提案，video_frames 查看提案，video_proposal 取 revision。用户确认后 video_apply({project,windowId,revision}) 更新未保存草稿。放弃用 video_discard。精修用 studio_preview 和 studio_apply。

工程 MCP 和 CLI layers 可以读取整个绑定工程或合成。局改优先用 video_edit_layers 传 revision 和 scope，或使用已开窗口。受保护工程禁止通过源码覆盖绕开保护。外部直接编辑仅在独立副本中进行，运行 vidbricks check --edits 并重开核对目标、范围外图层和手调。无法证明保留时，退回编辑器预览。

## 验收与交付

缺依赖时用 `npm ci --ignore-scripts`。首次抽帧或导出前，用桌面版「插件与工具」准备离线渲染，或运行 `npx --no-install vidbricks prepare`。各档均用 `npm run check`（含 `check --layers`）或 `video_check`。逐条核对 warnings。能运行 CLI 时用 `npm run check -- --edits` 核对单项编辑对实际输出的影响，标准样板用 `npm run check -- --frames` 实际抽帧。检查代表帧和转场，重点抽查指定编辑点。按局部等级逐档加测。

- L0 查画面和时长，L1 加查主体移动与改字。
- L2 加查调时、隔离和音画同步，L3 加查父子联动、复制与保存重开。

交付完整工程目录，至少保留根目录的 `vidbricks-project.json`、`vidbricks-refine.json`（新工程无精修时为 `{"positions":{},"landings":{}}`）、所有画面源码和素材目录。不要遗漏未选用的备选素材、字体和子模块。入口与 Stage 为内置别名。保留样板的 CLI 文件及验收文件。压缩交付时，先解压到独立目录再验收，告知用户在「打开工程」中选择含两份 JSON 的目录。用目标桌面版或其 CLI 查验实际交付副本，无法运行时注明未实测导入。

需要交付成片才运行 `npm run render`，复用未变的渲染结果。简要说明路径、可编辑项、素材限制和未验证项，勿交付凭据或会话记录。

## 批注与版本

仅处理用户提供的意见。不要主动读取或上传 .vidbricks 下的历史、批注、对话或附件。按目标、属性和左闭右开的帧段读取必要字段，区分定位与硬限制。目标失效、事件移动或意见冲突时先复核。逐条列出差异和未完成项。不要代替用户确认采用、清理版本或覆盖原稿。
