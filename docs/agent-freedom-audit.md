# Agent 理解能力与创作自由度排查

2026-12-25 · 0.6.0 源码 · `main` · `d83fa3c044e12e45929271e8d27c1c988d48c5c4`

[每次开发必读的十条禁令](agent-freedom.md) · [按证据排序的优化方案](agent-freedom-plan.md) · [上一轮实现记录](agent-editor-implementation.md)

**最先影响作品的是三处决定。** 宿主在 Agent 读到需求前就决定能否写入。同一任务在不同入口可能读到不同的约束。队列把一次回复结束当成了下一次改稿的起点。优先处理这些问题，保留自主规划、原生工具、直接制作和用户最终采用权。

## 读法与范围

以同一授权、原话、工程、素材和版本为对照，分别改变发消息的时机、表达、执行入口或交付方式。**复现**表示本机观察到请求、回包、候选或验证结果。**代码**表示能定位分支但未跑完对应用户场景。**待验**表示现有证据不足。风险优先级按后果和影响范围估计，没有使用频率数据。下文的限制指宿主改变了可用信息、工具或交付结果，无法据此推断模型本身的智能水平。

运行环境为 macOS arm64、Node.js v24.22.1。使用临时工程、固定协议替身、独立无头渲染器、合成素材及内存数据。没有请求真实模型，没有执行用户工程。Windows 和 WSL 仅核对共享实现及平台夹具。安装包和用户级 Skill 仅只读比对文件，未验证启动、补丁覆盖、原生客户端自行发现的 Skill 或实际厂商传输。本文没有修复下列问题。

| 编号 | 排查方向 | 主要结论 | 规则 |
| --- | --- | --- | --- |
| A01 | 默认 Skill 是否过度指导 | 默认可自主制作，按需章节存在题材倾向，来源有差异 | F02、F03、F08 |
| A02 | 重复注入、改写与上下文 | 四种替身实收原话。任务更新后多处读数不一致 | F05 |
| A03 | 关键词与决策 | 有权修改被拦，明确只看或等待选择时又能暂存 | F01、F02 |
| A04 | 原生工具、权限与编程 | 隔离执行可用，部分必需能力在发送后才报错 | F06 |
| A05 | 内外入口一致性 | 通道、草稿和应用权限有合理差别，工具说明有误导 | F02、F06 |
| A06 | 素材可见性及理解 | 素材可查，角色受措辞和语言影响，附件可能只送达元数据 | F03、F04 |
| A07 | 自由观察画面与声音 | 可自选帧和续读，旧观察的变化证据可能失效 | F04、F10 |
| A08 | 复杂动画与自定义实现 | 有多种创作路径，等价的原生文件改动可能只能预览 | F06、F09 |
| A09 | 验收误拒和创作偏好 | 静止讲解可误触动作要求，题材词可能引入玩法复核 | F07、F08 |
| A10 | 多轮记忆与改口 | 原生接续可用，专项状态和设计确认在追加时失配 | F02、F05、F08 |
| A11 | 失败恢复、手调与继续创作 | 选区可能扩大，缺少首稿仍继续，失败条目脱离队列 | F01、F05、F09 |
| A12 | 性能优化是否损伤能力 | 有可逆压缩和缓存正例，证据淘汰会引起重复取帧 | F04、F10 |

## A01 默认 Skill 与实际入口

**复现。** [主文件选择](../src/skill-manifest.mjs)优先使用显式配置，本次 `skillManifest` 返回 `source=project`。实际 [videoGuide](../src/video-guide.mjs) 主文 5,140 字节，主文件 SHA-256 前 12 位为 `78c85371234d`，主 Skill 目录 10 个文件的清单摘要前缀为 `2b473028d890`。清单只枚举 `vidbricks/`，未覆盖相邻的专项目录。不能用这一个摘要证明全部按需内容相同。

| 本机只读抽查 | 结果 |
| --- | --- |
| 仓库与 macOS 安装包内的 agent | 都标 0.6.0，主 Skill、agent-draft、agents、intent、observations 相同。agent-task、agent-codex、编辑器 assistant、chat-queue、ai-conversation 五个文件不同 |
| CC Switch 用户主副本与 Codex 同步副本 | 两份主文均为 `13fbdc56caba`。与仓库在素材查看顺序、任务 CLI 提示、章节组织等方面不同。没有证据证明本次任务同时加载两份 |

[默认 Skill](../skills/vidbricks/SKILL.md)允许自主决定规格、工具和音画方案，审图按需，也允许不使用推荐资源。没有发现一律先审稿、先绑定模板或先调用 `video_begin` 的通用要求。[按需工作流](../skills/vidbricks/references/workflow.md)同时讨论胜负、阵营、关卡和广告专项复核，非游戏任务读取时可能引入无关提示。**待验**其对作品的实际影响，不能因见到题材词就删掉相关创作能力。

## A02 原话、Skill 注入和动态上下文

**复现。** 调用 [createWithAgent](../src/agent-task.mjs)，使用 [本地协议替身](../test/native-client-fixture.mjs) 的只记录模式。每种协议同一会话发两次，首轮含换行、引语、保留要求，附合成 PNG、目标层和范围 `[2,24)`。比对替身收到的正文和启动字段，排除工具描述中提及 Skill 名称的干扰。

| 替身 | 首轮完整主文位置 | 续轮正文含完整主文 | 原话在开头且目标范围送达 | 任务工具连接 |
| --- | --- | --- | --- | --- |
| Codex | developerInstructions | 否 | 两轮均是 | stdio 配置已生成 |
| Claude Code | 用户消息 | 否 | 两轮均是 | 任务通道 |
| ACP v1 | 用户消息 | 否 | 两轮均是 | 任务通道 |
| Pi | 用户消息 | 否 | 两轮均是 | 任务通道 |

[请求构造](../src/agent-draft.mjs)会生成多个版本的文本，[发送逻辑](../src/agents.mjs)按会话选择。本组没有在同一轮的用户正文和开发者指令中重复发送完整主文。各替身能力记录有 35 个工具名，不能当作 35 个工具实调通过。

**复现。** [任务通道](../src/agent-channel.mjs)以原包写入初始上下文，随后通过 [exchange](../src/agent-tool.mjs) 走同一任务目录。用 `video_begin` 追加参考图、必用图、专项复核，设置 720 × 1280、4 秒。先读选区，再取任务与文件。初始为 640 × 360、3 秒，无素材绑定。

| 查询 | 规格 | 新增必用和参考 | 专项内容 |
| --- | --- | --- | --- |
| video_task | 新 | 两者都有 | 有 |
| studio_selection | 新 | 均为空 | 无 |
| CLI context | 旧 | 均为空 | 无 |

[选区刷新](../src/agent-draft.mjs)仅更新部分字段。[任务文件读取](../src/agent-tool.mjs)直接读 `context.json`，[调度器](../src/agent-task.mjs)在启动和确认追加等节点重写，普通工具修改没有统一刷新。[任务指令](../src/native-tools.mjs)仍可区分作者描述与用户原话。初始选择和后续绑定都值得保留，缺少的是明确的来源、版本和当前有效值。此处未证明编译丢掉了必用素材。

## A03 宿主提前决定可执行动作

**复现。** 直接调用编辑器的 [messageAction](../runtime/src/editor/intent.mjs)，按[服务端的只读映射](../runtime/agent-turn.mjs)把 `action === 'consult'` 传给[草稿](../src/agent-draft.mjs)的 `readOnly`。在同一个选中图层上读取最新 revision，固定调用 `studio_preview` 改位置。此处复现的是分类和工具权限，未让模型决定是否调用。表中“允许”指得到候选，未应用，原稿未变。

| 用户要求 | 实际表现 | 判断 |
| --- | --- | --- |
| 不要只提建议，请直接改 | consult，拒绝位置修改 | 否定被当成只读，直接削弱可用工具 |
| 先别改，告诉我问题 | refine，允许 | 只读意图未得到可靠保护 |
| 只分析，不要修改 | consult，拒绝 | 应保留 |
| 能不能把标题缩小一点？ | refine，允许 | 问句仍可编辑。这里只测权限，不判断修改内容是否匹配 |
| 请把标题换成「只分析」 | refine，允许 | 引语不改变权限 |
| 先给我看设计稿，确认后再做 | required，拒绝暂存 | 应保留 |
| 先出两个方案，我选完再动手 | 未要求确认，允许 | 用户指定的选择节点漏掉 |

[确认检查](../src/design-review.mjs)能拦下已经声明的确认要求，差异发生在解析和传递阶段。不能通过把所有问句切成只读或所有任务强制审图来修。

## A04 原生工具、权限与编程

**复现。** [能力检查](../src/agent-capabilities.mjs)已经核对指定工具和原生工作区写入。对同一个 ACP 本地替身，分别要求不存在的工具、原生工作区写入、图片输入。前两次 `session/prompt` 新增 0 条，第三次新增 **1 条**，最后却报“未发送任务”。[runAgent](../src/agents.mjs)在启动前只校验一部分能力，完整校验还发生在返回阶段。必需能力与可选附件必须区分。此处证明请求已送至替身，不能据此断言已产生模型费用。

**复现与代码。** 本机 [隔离工作区](../src/author-workspace.mjs)列出 JS、TS、Python、FFmpeg、FFprobe。[原生运行器](../src/author-native.mjs)仅在 Darwin 探测后三者。[video_compute](../src/scene-compute.mjs)解释有限语法，另有 `video_run`、工作文件和客户端自己的工具。后者受原生权限约束。不能把 Windows 缺少这三个宿主运行器解释为客户端没有终端。保留只读挂载、受控路径和实际资源上限。

## A05 内外入口的工具和应用边界

**复现。** 同一工程分别用整场、选区、咨询创建草稿。[video_task](../src/native-tools.mjs) 的 `capabilities.scene` 都指向 `video_compute replace`。对同一现有对象调用 `video_patch`，整场成功，选区要求改用 `studio_preview`，咨询拒绝写入。三者都能读写 `work/` 临时文本。只读工程保留私下试算能力是有用的。问题在于 [能力描述](../src/video-guide.mjs)没有准确说明当前可提交的范围和路径。

**代码与回归。** [受邀任务](../src/studio-tools.mjs)不开放直接应用，[在线窗口和工程 MCP](../src/mcp.mjs)分别面对窗口草稿和磁盘工程，[CLI 生成](../src/agent-cli.mjs)持久化新工程。保留这些权限差别。[跨入口测试](../test/author-parity.test.mjs)实调读取、脚本、暂存与抽帧。[原生任务测试](../test/native-draft.test.mjs)核对未保存稿和过期凭据。Codex 非 WSL 可配置临时 MCP，其余通过[任务通道](../src/agent-mcp.mjs)连接。只读终端无法写请求文件且没有已连通的替代通道时，工具目录可能存在但工具不可达。**待验**各真实客户端的路径、权限、沙箱和文件返回。

## A06 素材、原件与引用含义

**代码与回归。** [工程视图](../src/agent-workspace-view.mjs)支持清单、上下文、资产和文本续读，提供 offset 和版本校验。搜索单页最多 200 项，文本单次请求的 limit 上限为 8,388,608，按字符串位置切页。保留敏感路径和符号链接隔离。[素材清单](../src/task-media.mjs)包含字体，也区分必用和参考。列出文件、能打开文件、客户端接到图像和理解画面分别记录。

**复现。** 给 [mediaRole](../runtime/production-evidence.mjs) 同一个已标为参考的 `x.mov`。`参考玩法 @【素材 · x.mov】` 和 `不要参考玩法 @【素材 · x.mov】` 都返回 `gameplay`。改成 `参考玩法 @【Media · x.mov】` 或 `@【素材 · x.mov】 仅参考玩法` 都返回 `reference`。实现只解析特定标记前至多 48 个字符的提示词，必用标志优先。[复核](../runtime/agent-review.mjs)会用到该角色。已证实分类差异，未证明模型最终采用了错误素材。

**复现与代码。** A02 的同一合成图在 Codex 的 `turn/start` 找到图像数据，未声明图像能力的 ACP v1 在 `session/prompt` 只有素材信息，没有图片块。[Pi](../src/agent-pi.mjs)按模型能力附图，[Claude](../src/agent-claude.mjs)构造图片内容。本次这两种替身的正文记录不足以核实收到的图像字节。需保留[任务工具](../src/agent-task.mjs)按需读图的途径，并分别说明内联、可调用、已返回和不可达。用户要求必须带图时另按 A04 处理。

## A07 自选帧、音频与变化证据

**代码与回归。** [观察工具](../runtime/observations.mjs)允许按帧、秒、事件偏移、区间与步长取样，也支持区域、图层和缩放。视频素材的 720 长边预览可走 JPEG，工程帧可取原尺寸 PNG。单帧 16,777,216 像素和单页 16,000,000 个编码字符是不同约束。可裁切或续页。没有发现全程只能看八帧的限制。

- [任务 CLI](../src/agent-tool.mjs)的 `--collect` 支持按版本续读。[回归](../test/runtime-handoff.test.mjs)对两份 SVG 分别请求 13 次同一帧，按 5、5、3 返回，顺序和数量保留，重复内容共用文件。WAV 落盘有 RIFF 头。音量统计和文件头均不能证明模型听过声音。
- [原生观察测试](../runtime/test/native-observations.test.mjs)用 FFmpeg 生成 96 × 64、10 fps 的 WebM，取 10 帧并重读。同路径换为青色画面后版本与像素变化。保留 `clientReceived` 和 `observed` 未知的表示，宿主返回不代表客户端看过。

**复现。** 直接向[证据记录](../src/agent-feedback.mjs)的 `capture('video_frames', …)` 输入合成的 1 × 1 PNG。固定合成、版本、全幅视图、30 fps、600 帧时长和同一变化目标。给[交付核对](../runtime/design-evidence.mjs)相同的通过说明，引用不同像素的第 0、1 帧。

| 顺序 | 变化核对结果 |
| --- | --- |
| 先记 0、1，再补到共 512 个视图 | 两次均通过 |
| 再记第 512 帧，共 513 个视图 | 摘要仍记 513 帧，`differentFrames` 为假，变成未验证 |
| 同版本重读第 0、1 帧 | 恢复通过 |

近期视图索引只保存 512 条，早期指纹被淘汰。此项复现的是证据生命周期，未真实渲染 513 帧，也没有发现第 513 帧被拒绝。重复取帧提示和界面回显数量不应变成工具上限。

## A08 复杂创作、编程和文件回收

**代码。** [绘制模块](../src/authoring-session.mjs)允许 64 个文件，单文件 256,000 字节，合计 1,500,000 字节。[临时工作区](../src/author-workspace.mjs)另有 2,048 个文件、单文件 64 MiB、总计 128 MiB 上限。[场景预算](../runtime/src/creation-limits.mjs)按展开后计算，最多 4,096 层、120,000 个运动关键帧、1,800 秒、108,000 帧。96 个镜头探针与 Agent 自选取帧分开。上限可能影响大规模程序动画，尚未测得提高上限后的内存或稳定性，不能直接取消。

**复现。** 在[固定工程](../runtime/test/creation-case.mjs)里，用编辑器授权操作生成一次位置变更 `[13,14]`，给[文件回收](../src/agent-draft.mjs)的 `fromFiles` 与 `studio_preview` 比对相同的完整目标文档。每次从原版重新开始。

| 唯一改变的条件 | 原生文件回收 | 工具候选 |
| --- | --- | --- |
| 没有绑定素材 | 可重放 | 有相同目标文档 |
| 仅绑定一份参考 SVG | 仅预览 | 有相同目标文档 |
| 仅绑定一份必用 SVG | 仅预览 | 有相同目标文档 |

分支在逐字段重放前即检查绑定列表。位置变化仍可能影响素材可见性，应允许进入等价重放和素材复核，不能直接批准应用。本次未测试最终采用。未知字段、只读、越界、依赖变化、不可重放和同属性冲突仍需保护。

## A09 验收、动静和题材判断

**复现。** 固定一个只有静态文本的 `Lecture` 场景，用 `video_write` 写入 `scene.json`，只改原话。读取工作稿的 `issue` 与 `scopeNote`。

| 原话 | 结果 |
| --- | --- |
| 介绍动画制作原理，画面保持静止 | 提示工作稿尚未完成，要求添加可编辑关键帧或动画 |
| 制作一个关于动画历史的静帧 | 没有上述问题 |
| 制作动画，标题飞入 | 静态稿缺少动作被正确指出 |
| 一分钟讲座，谈谈 gameplay 的历史 | 玩法识别为 `demonstrate`，出现 `video_verify` 提示 |

[场景检查](../runtime/agent-scene.mjs)的 `needsMotion` 影响[编译](../src/authoring-session.mjs)，失败可留作未完成工作稿。[玩法识别](../runtime/src/creation-requirements.mjs)影响复核提示，后续还要经过[交付规则](../src/design-review.mjs)与[证据核对](../runtime/design-evidence.mjs)。前者已影响工作稿状态，后者仅证实增加了复核提示。不能把两者都写成最终导出被拒。需区分内容主题、用户明确要表现的动作、实现方法与未提供证据。

## A10 多轮上下文、专项退出与设计确认

**代码与复现。** [会话存储](../src/agent-sessions.mjs)支持原生会话接续。[编辑器](../runtime/src/editor/assistant.mjs)取最近八条已采用或当前回合记录交给[对话模块](../runtime/src/editor/ai-conversation.mjs)组装。[服务端](../runtime/agent-turn.mjs)调用 `createWithAgent` 时没有直接转交该 `conversation`。单独给 `createWithAgent` 传带唯一标记的 `conversation`，A02 的八次请求均未见该标记，未显式给历史时 `video_task` 的历史为空。原生客户端可自行记忆，不能据此推断八轮后一定失忆。新对话携带当前简报与新输入也不等于恢复原会话。重点待验的是会话失效、切换客户端、重开工程时能否找回用户已采用的决定。

**复现。** 对[同一草稿](../src/agent-draft.mjs)分别测试专项变更、设计变更，以下均为本地调用，未让模型自行解释追加内容。

- 从未选专项的任务没有广告专项提示。指定 `reviewProfile=game-ad` 后，`video_task` 有专项内容。`revise('改成课程讲解，不要再做广告')` 后仍有。再用 `video_begin` 明确设为 `general`，`video_task` 已退出，`currentContext()` 仍带旧专项。任务追加、显式切换、各入口刷新都要核对。已有候选时还要保护旧稿，不能强行重开覆盖。
- 用 `video_workspace` 展示一帧合成设计图，本地确认回调同意。各从已批准状态追加“设计不变，只在完成后告诉我总时长”和“改成夜景，换个构图”，两次均从 `approved` 回到 `required`。`revise` 只要发现已有设计就清掉设计并要求确认。后者需要重审，前者不涉及画面。设计许可、候选验收、最终采用各自绑定对象和版本。

## A11 选区续改、排队、失败恢复与手调

**复现。** 用临时起始工程启动本机编辑器，在时间尺按 Shift 选中 `[18,37)`，播放头在第 26 帧。拦截本地 `/ai` 并记录请求。首句“片段慢一点”，固定返回传入文档和相同的 `nextScope`。第二句“再慢一点”，仅改变发送时机。

| 路径 | 第二次实际请求 | 用户所见摘要 |
| --- | --- | --- |
| 首次完成后直接发 | refine，范围仍为 `[18,37)` | 当前合成 |
| 首次执行中排队 | refine，范围变成 `all` | 当前合成 |

[快照与发送](../runtime/src/editor/assistant.mjs)在前稿未返回时可能取不到继承范围。输入清空、队列的 `preserve` 分支和[摘要](../runtime/src/editor/assistant-task.mjs)没有共同指向有效目标。已证明请求扩大，未实际写坏工程。另发“就用这版”得到新一轮 refine 请求，没有自动采用。保留明确的采用操作，避免把口语直接升级成应用授权。

**复现。** 同一编辑器用固定回包分开试验。

- `native:true` 并仅答“已收到部分文件，尚未生成可预览的工作稿。”时，排队的“把片尾再拉长两秒”仍以 refine 发出。返回 `previewOnly:true` 和 `next` 时，另一次试验仍发出后续 plan。存在回答或文档都不能证明下一项依赖的可编辑版本已就绪。仅预览时发送逻辑回到基础文档。
- 让已开始处理的排队项“故障”收到 HTTP 500。它从队列消失，后面的“调整结尾”和输入框草稿仍在。[队列](../runtime/src/editor/chat-queue.mjs)先移出条目，仅在未 handled 时放回。[对话模块](../runtime/src/editor/ai-conversation.mjs)在开始时已标记 handled。已证实原位重试路径中断，未证实后端或聊天记录永久丢失。自动重发可能导致重复执行。

**回归。** [手调保护](../test/agent-editor-freedom.test.mjs)覆盖从空工程写入、手改标题，再分别用 `studio_preview`、`video_patch` 和 `video_write` 改标签，标题保留，选区内整稿写入被拦。两例结构相近，不能充当两个独立题材的完整验收。[交接回归](../test/runtime-handoff.test.mjs)另有静态讲解和运动图形、关闭自动配音效、原生与工具合并和冲突路径。仍需把排队、换源、调时、并行手调、重开与导出连起来测。

## A12 性能与能力保留

**复现。** 对 80 行含重复属性的选中图层调用 [promptContext](../src/agent-draft.mjs)，序列化 UTF-8 从 8,560 降到 1,968 字节。把 `common` 与每行合并后深比较一致。这是单个构造样本的字节数，不能换算成真实 Token、费用或理解质量。原生观察回归中，两轮同源十帧首读分别约 498、188 毫秒，同版重读约 2、1 毫秒。样本太少，不作端到端速度承诺。

**代码。** [观察缓存](../runtime/observations.mjs)命中前仍需读取和校验源文件，[工作副本](../src/agent-copy.mjs)有文件克隆和回退复制路径。大文件耗时需分阶段测量。A07 的证据丢失可引起额外取帧。[宿主多轮策略](../src/agent-turn-loop.mjs)启用时默认三轮，未启用时没有这层循环，不能解释成原生工具全局只能调用三次。不要用压缩原话、强制短会话、降采样或固定重试次数解决耗时。

## 离线复核记录

以下为仓库根目录的 zsh 命令。会运行临时工程、原生工具夹具和本地无头渲染器，使用已有依赖。测试集合重复运行按一次计数。

```sh
node --import ./runtime/test/offline-environment.mjs --test --test-concurrency=2 --test-reporter=spec test/agent-{capabilities,continuity,design-interactions,editor-freedom,frame-efficiency,permissions,profile,proxy,turn-loop,workspace-view}.test.mjs test/author-{experiments,js,media-context,native,parity}.test.mjs test/{native-agents,native-draft,skill-manifest,tool-registry,runtime-handoff}.test.mjs runtime/test/{native-observations,manual-edits,chat-intent}.test.mjs
node runtime/test/verify-agent-input.mjs
node runtime/test/verify-native-agents.mjs
```

23 个测试文件共 181 项通过，0 失败、0 跳过。两个独立界面脚本通过，覆盖输入、追加、排队、协议替身、授权、确认、恢复及部分预览与导出对照。上述命令只复跑已有回归。各节单独列出的反例来自额外临时探查，未加入仓库测试，也未计入 181 项。它们应在对应修复前转成可重复的跨案例测试。尚无真实模型理解与创意质量对照、双端正式安装包实测、长项目资源峰值或用户使用频率数据。
