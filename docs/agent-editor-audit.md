# VidBricks 0.5.2 创作与编辑能力排查

[优化方案与验收顺序](agent-editor-optimization.md) · [产品定位](product-principles.md)

[版本和入口](#版本和实际入口) · [个例与题材](#个例与题材规则清单) · [工具和协议](#skill工具和协议的实际限制) · [手调与交付](#手调续改和交付) · [容量与速度](#容量与速度) · [复核方法](#离线复核)

**同样的用户要求，换入口、换题材或换一种写法，当前实现可能改变工具能否使用、候选是否被接受，甚至改变用户已经调好的内容。** 优先处理这些可以确定复现的差异。历史报错不能统一归因给模型，也不能假定今天看到的代码就是当时的程序。

共 51 条记录，含 14 条个例和题材规则、18 条 Skill 和工具协议问题、12 条编辑与交付问题、7 条历史或性能与容量记录。多条记录可能指向同一个根因。定位重复报错时按下表判断。

| 对照结果 | 首先查哪里 |
| --- | --- |
| 相同参数直接调用成功，窗口包装后失败，或参数进入工具后丢失 | VidBricks 适配层与参数定义，见 A10、A13 |
| 输入工程相同，换个产品名就多了玩法要求、自动配乐或动作门槛 | VidBricks 的需求推断、默认值与验收，见 C01–C08 |
| Agent 提交缺字段的工程或写错脚本 | 先查该步的生成内容。再核对工具有没有返回具体字段、可用原稿和增量修复入口，见 A17、A18、S01–S02 |
| 宿主有图，客户端实际显示更少 | 分别数解码输出、协议回包、客户端接收与模型可见项，见 A14–A15。缺少下游证据时不归因给单一环节 |
| 候选改到未授权对象或抹掉手调 | 即使输入确实有误，编辑器仍应拦住越界应用并允许保留好稿，见 M01–M06、M11 |

## 范围与证据读法

以 `31c886f` 加本地已有修改为开发版。先核对实际注入与适配层，再沿入口读到编译、工具回包、编辑、保存和交付。下表的行号指这份快照，提交短号是相关行的历史线索，可用 `git blame -L 起,止 -- 路径` 核对，不能由此判断作者动机。本文是排查结果，方案编号对应下一步工作，均不表示已经修好。

- **复现** 表示用本地函数、适配器或临时工程对照得到，说明所列层级的行为。**代码** 表示沿实现可以确认的规则。**待验** 表示尚需连接实际客户端、安装包、UI 或检查调用可达性。另列**历史**日志和**测量**，不外推到所有任务。
- 用 `git ls-files -co --exclude-standard` 清点常规源码、配置、Skill 和测试，按题材词、对象名、固定参数、上限、权限、异常及回退条件筛查。共 679 个文本文件，含 `bin.mjs` 1、`src` 98、`runtime` 非编辑器非测试部分 151、编辑器 61、脚本 37、Skill 和插件 28、macOS 9、Windows 12、测试 282。未计第三方依赖、编译物、锁文件、历史归档、媒体和项目说明。另查 starter、用户级 Skill、安装包及原工程离线包的相关入口。
- 其中题材与效果词宽筛命中 142 个文件，含测试 84 个。限额、权限与报错等宽筛命中 553 个，二组有重叠。命中不计为缺陷，逐处核对会不会改变通用路径，区分特判、正常预设、必要兼容和回归夹具。没有逐条执行所有历史提交，也没有对任意语言输入或第三方扩展证明不存在其他分支。
- 所有复现用自有临时数据或只读内存副本。未发起真实模型任务，未改动用户工程、客户端配置或安装包。以下结果没有把自动审查、渲染成功和人工审美评价混为同一项。

## 版本和实际入口

| 样本 | 能确认的行为 |
| --- | --- |
| 两轮历史实机请求 | 主 Skill 摘要前缀 `a00e88e17f28`，与 `e575e29` 一致，没有一律先审图的要求。不能用后来加的设计确认解释这次耗时 |
| macOS 安装包 `Contents/Resources/agent` | 默认主 Skill `312e14cdbddc`，要求先审图。工程 MCP 另有自动应用引导。取帧代码每页最多 12 张，未见开发版的任务票据注入 |
| 原工程自带离线 CLI | `offline/node_modules/vidbricks` 内的取帧实现和安装包相同，缺少开发版 `agent-host`、`agent-mcp`、`agent-workspace-view` 模块。不能以安装版或源码替它报告能力 |
| 用户级 Skill | CC Switch 主副本与客户端副本主文件 `e90c508a16a5`，要求改稿前展示多张图片。同步一致不能证明桌面任务使用了它 |
| 开发工作树 | 默认主 Skill `0c7abdfc29e6`，默认自主制作。支持任务票据、待应用候选、路径取帧、数量与续取位置、完整区间音频统计。取帧每页 8 张是这轮开发加入的固定分块，仍需替换 |

**复现与代码**　以上三套程序都报 0.5.2，`src/state.mjs` 的协议值都是 14。[连接检查](../src/app-plugin.mjs#L5)无法据此区分。逐字节比对安装包与工作树同路径文件，`src` 97 份中 26 份不同，运行时非编辑器部分 147 中 8，编辑器 61 中 6，Skill 和插件 28 中 5。只算共同路径，未断言运行中的进程已加载哪一份。见 [macOS 启动](../macos/workspace.mjs#L216)、[工程 CLI](../macos/project-cli.mjs#L10)、[Windows 启动](../windows/studio-agent.cmd)、[Skill 选择](../src/skill-manifest.mjs#L19)和[注入实验](product-principles.md#先查本轮实际用了哪份-skill)。

应分开验证以下入口。**受邀任务**经 [任务 MCP](../src/mcp.mjs#L283) 或任务通道读当前候选，开发版不提供直接应用工具。**窗口连接**经 [App MCP](../src/mcp.mjs#L267) 和 [Hub](../src/app-hub.mjs#L82) 访问在线窗口，另有应用路径。**工程 MCP 与离线 CLI**以磁盘为基准，工程 MCP 可按提案版本应用。**原生终端**直接面对工作目录。**本地编辑器**还持有未保存值、选择和版本。任一路径成功都不能代替其余入口。

## 个例与题材规则清单

| 编号 | 已核对的行为与位置 | 取舍 |
| --- | --- | --- |
| C01 | **复现** [游戏路由](../runtime/src/game-creative.mjs#L52)（`85b70bd`）把纸牌、数独等作为产品信号，另排除咖啡、汽车广告等。实体纸牌包装广告变成 direct，换成积木是 off。咖啡主题和茶饮主题的麻将买量需求能走不同路径。续作只回看最近 8 条 | P0-D。按明确推广目的、产品与当前任务判断。仅当需要专项建议时加载，允许退出和纠正 |
| C02 | **复现** [编译入口](../src/authoring-session.mjs#L94)自行再算 `casualAd`，未加载专项 Skill 也影响[要求](../runtime/requirement-evidence.mjs#L11)、[声音](../runtime/video-sound.mjs#L96)和[复核](../runtime/agent-review.mjs#L623)。同一 10 秒静态标题，纸牌得到 ad 提示及 128 BPM，积木没有该提示且为 96 BPM。此对照未触发强制玩法交付 | P0-D。把专项建议与编译、自动配乐、验收分开，不能只关掉 Skill 文本 |
| C03 | **复现** [范围推断](../runtime/src/creation-impact.mjs#L105)（`4eb2279` 等）对“第几关起都几个同色球融合”和英文 four/five balls 设路径，换成方块、星星失效。选中文本说“不要另做一条，只修改选中文字”可返回 new。见[预告](../runtime/src/editor/assistant-task.mjs#L40)和[关联轨道](../runtime/src/linked-tracks.mjs#L118) | P0-D。区分预告与写入授权。保留单次事件、指定区间、后续规则的区别。未证实受邀选区实际越权 |
| C04 | **复现** [要求提取](../runtime/src/creation-requirements.mjs#L164)（`0c2f456`）与[事件验证](../runtime/creation-verification.mjs#L94)对“把3个球改成红色”报缺已发生融合，换成方块不报。真正的方块融合又可能漏掉。只吸同色、阵营、来源数与结果出现被绑定到特定玩法词 | P0-D。把匹配条件、参与者和事件结果写成数据。保留显式要求的校验，缺证据诊断不等同于每次禁止提交 |
| C05 | **复现** [动作判断](../runtime/agent-scene.mjs#L244)（`c2a3774`）列举旋转木马、门、餐厅及运动鞋等例外。同一静态海报，旋转餐厅、运动鞋通过，旋转楼梯、运动相机报缺动作。[编译降级](../src/authoring-session.mjs#L108)允许试作，但 [deferred](../src/design-review.mjs#L55) 会挡住正式候选 | P0-D。对明确动作及其对象和时段验收，去掉名词例外清单 |
| C06 | **复现** [主体计数](../runtime/agent-scene.mjs#L18)及[类别](../runtime/creation-verification.mjs#L170)从量词、角色、重复、模拟、editableSets 推断。两个不同 ID、位置和文字的可编辑标题，要求“分别可编辑”被拒，只加相同 ID 的集合后通过。星星与粒子也有差别 | P0-D、P0-F。直接验证独立操作结果，声明用来消除歧义 |
| C07 | **复现** [保留要求](../runtime/src/creation-requirements.mjs#L134)和 [reviewChoices](../runtime/creation-intent.mjs#L228)会把“保留简洁风格”“保留原图的透视关系”当作必须存在的对象。备选路径、父层名也可能参与文字匹配。[当前验收](../runtime/agent-review.mjs#L610)仍调用 | P0-D。可定位的对象、事实与创意方向分别检查。出现名字不能证明可见或已保留 |
| C08 | **复现** [自动声音](../runtime/video-sound.mjs#L54)与[质量检查](../runtime/creative-quality.mjs#L71)使用相近的五类动作词（`84dd1e1`）。两次翻页后有结束事件，“最后一次翻页”配到结束，换成点击正确。“不要卡点”仍可触发 sync。“只留同期声”“不要补音效和音乐”在已有对白时仍添加两条声音 | P0-D。按实际事件身份、禁用项及声音来源验证混音。编排与验收分离，保留自主配乐能力 |
| C09 | **代码与复现** [音色与选材](../runtime/video-sound.mjs#L262)偏向奖励、金币、消除等。[资源排序](../runtime/resource-selection.mjs#L7)（`716d409`）把 Ready、Level Up 等名称当语音，动效 Ready 被过滤，Done 保留。[复用开关](../runtime/resource-plan.mjs#L3)对“主题是离线办公，允许公开库”返回 false | P0-D、P1-C。资源标签可以用于排序。是否人声、可用、已授权各有独立依据 |
| C10 | **代码** [编辑意图](../runtime/src/editor/intent.mjs#L28)单列“只复用 Q 弹”。[复用实现](../runtime/creation-reuse.mjs#L31)（`c482339`）找不到精确对象时可取首个模板近似。[资源计划](../runtime/resource-plan.mjs#L9)固定果冻弹入示例 | P1-C。按精确、近似、自创的用户偏好处理任意效果。**待验** 未找到 resourceScope、resourceNeeds 等在当前主链路的直接调用，不能把旧逻辑算作每轮都执行 |
| C11 | **代码** [效果细调](../runtime/src/effect-detail.mjs#L3)、[批注](../runtime/src/note-detail.mjs#L6)（`0c2f456`）、[菜单](../runtime/src/editor/notes.mjs#L257)与[面板](../runtime/src/editor/resource-hub.mjs#L700)的局部精确百分比路径只覆盖光晕半径、蒸汽密度 | P1-C。让任何已声明单位、范围和插值的参数共享局改能力。其他效果已有的普通面板仍保留 |
| C12 | **代码** [旧组件名称表](../runtime/src/editor/library-model.mjs#L8)（`85bba63`）让无元数据的同名组件 Water、Warning 也可显示成水流粒子、警戒线。[简写补全](../runtime/creation-defaults.mjs#L26)对缺 id 或 kind 的至多两层文图采用 vb-product 等固定构图 | P1-C。旧名称随迁移数据走，简写允许普通视觉主体。完整场景没有统一套此模板 |
| C13 | **代码** [版本生成](../runtime/variants.mjs#L27)默认保留音乐、品牌、商品、价格、时长。[重构](../runtime/src/rebuild.mjs#L9)（`d7df5ee`）在保留策略下把所有图片槽及名字带 price、logo 等的图层当身份，连顺序、透明度和关键帧都可被冻结。[选区入口](../runtime/selection-candidate.mjs#L40)默认不同 | P0-B、P1-C。明确何者是锁、何者仅是保留建议。允许用户指定实验变量及其余不变量 |
| C14 | **代码** [翻译](../runtime/translation.mjs#L13)（`8867738`）统一设成广告本地化编辑，[空工程建议](../runtime/src/editor/assistant-ideas.mjs#L27)集中在广告。与直接调用原生 Agent 的整片创作路径不同 | P1-C。按工程、受众和术语表选择语气，数字、变量、既有译法的校验保留 |

### 哪些应该保留

- [旧关卡转换](../src/legacy-level.mjs#L77)按项目结构、源码指纹及旧尺寸识别，有专用对象和文件名。把它留在版本化迁移器，验证旧工程能打开、相似新工程不会误入。不要为了清理特判删除旧作品支持。
- [规则引擎](../runtime/src/rule-engine.mjs#L83)的阵营、距离、数量和时间条件，[效果预设](../runtime/src/effects.mjs#L19)、[声音预设](../runtime/src/sound.mjs#L4)及[可选奖励渲染](../runtime/src/reward-renderer.mjs)都有明确用途。只有它们被自动强加、成为唯一写法或决定其他作品能否通过时才需要解耦。
- [专项 Skill](../skills/casual-game-creative-director/SKILL.md)可讲买量创意、玩法与测试方法。主 Skill 的格式示例可保留。[旧案例](../runtime/test/creation-case.mjs#L9)、[规则测试](../runtime/test/rule-engine.test.mjs#L123)、[编辑保护](../runtime/test/verify-creation-protection.mjs#L62)及[基准](../runtime/test/benchmark-creation-audit.mjs)高度重用球、磁铁、固定序号和帧。它们能复现旧故障，不能单独证明独立对象、事件与时段编辑具备通用性。未找到据此认定“生产代码按第 23 个对象 ID 写死”的证据。
- [当前画质检查](../runtime/agent-review.mjs#L402)里的低对比、相似帧等有提示性质。应分别检查哪一项会抛错、哪一项只记警告。不能把每条提示都列成禁止创作。

## Skill、工具和协议的实际限制

| 编号 | 现状、后果与证据 | 对应工作 |
| --- | --- | --- |
| A01 | **代码** [主 Skill](../skills/vidbricks/SKILL.md#L14)正文按需审图，标题仍要求先展示。[窗口插件](../plugins/vidbricks/skills/studio-editor/SKILL.md#L6)（`31c886f`）要求受邀时走 studio_task，连局部修改都先出多图、等批准，整片路径还要求逐页读提案。与[受邀工具](../src/mcp.mjs#L283)和[主流程](../skills/vidbricks/references/workflow.md)冲突。插件被选用时会影响 Agent，不能推定每次都加载 | P0-A、D |
| A02 | **代码** [章节截取](../src/video-guide.mjs#L81)依赖中文标题，专项章节又按位置拆分。[打包](../scripts/package-skill.mjs#L14)的单文件内联专项附录，ZIP 分目录。[清单](../src/skill-manifest.mjs#L43)只覆盖所选目录，无法反映每次额外取的专项文本。[任务](../src/agent-task.mjs#L60)与 [Codex](../src/agent-codex.mjs#L118)新会话可双发主 Skill。预先算的提示摘要、是否恢复会话及最终加 profile 的包不完全一致 | P0-A、P1-A |
| A03 | **复现** [消息分类](../runtime/src/editor/intent.mjs#L40)选中对象时“只分析”得到 consult，“请勿动手，仅指出问题”得到 refine。“只复用 Q 弹”得到 generate，“只复用弹跳”得到 refine。[编辑器自动模式](../runtime/src/editor/assistant.mjs#L387)会把带 ids 的选区或区间的 generate 再改回 refine。[任务创建](../src/agent-draft.mjs#L145)收到“先给我设计稿，等我确认后再做”仍可暂存，传 requireDesignApproval 才挡住。[设计确认](../src/design-review.mjs#L12)强制至少两张不同图片及 outcomes。分类或暂存不代表已写盘 | P0-D |
| A04 | **代码、待验** [会中补充](../runtime/assistant.mjs#L52)可送到 Codex、Pi，创作任务仍保存初始 prompt。[工具编译](../src/authoring-session.mjs#L94)可能继续按旧要求添加声音或验收。选择工具可更新 [currentContext](../src/agent-draft.mjs#L179)，但[邀请和外部续轮](../src/agent-task.mjs#L31)仍引用初始上下文。Claude、ACP 未见相同中途转发 | P0-D、P1-A |
| A05 | **复现** 没有明确 settings 时，[briefFor](../src/authoring-session.mjs#L37) → [解析](../runtime/src/brief.mjs#L5)在 800×600、25 fps、16 秒工程将“保留竖屏素材原样，只修字幕”推成竖屏，“参考素材是60fps，工程不变”推成 60 fps，“末尾追加 2 秒黑场”推成总长 2 秒。受邀任务通常已传当前规格，不能外推到所有窗口 | P0-D |
| A06 | **复现** [能力断言](../src/agent-capabilities.mjs#L80)未核对 tools 和原生工作区写权限，要求缺失工具且不可写仍通过。[运行器](../src/agents.mjs#L130)的结果检查晚于执行。Codex、ACP 无 cwd 回报也可标 verified。声明、配置、实际调用和模型可见性不等价 | P0-A |
| A07 | **代码、待验** [协议注入](../src/agent-mcp.mjs#L19)仅 Codex 配置本轮 MCP，其他走桥接。[ACP](../src/agent-acp.mjs#L75)未声明宿主 FS 与终端，自带工具的客户端另计。Codex、Claude 图片声明偏乐观，ACP、[Pi](../src/agent-pi.mjs#L105)可略过不支持的附件，声明支持音频也未必有相应输入编码 | P0-A、E |
| A08 | **代码、待验** [权限判定](../src/agent-permissions.mjs#L49)依赖命令与路径解析、固定应用目录和临时目录前缀，缺少路径时也可能通过。[ACP](../src/agent-acp.mjs#L61)先处理权限再核对活动会话，有回退到持续允许的分支。[Claude](../src/agent-claude.mjs#L33)转交的请求逐次询问。权限可能过宽，也可能反复中断创作 | P0-A、B |
| A09 | **复现** [工程视图](../src/agent-workspace-view.mjs#L14)（`bd15864`）先列再递归。给 starter 模拟增加顶层 scripts、参考图目录，manifest 抛“项目资源不在受控可见范围内”，assets 正常。[任务](../src/agent-task.mjs#L57)发送前会取 manifest。根 README.md 列表可读但直接读报错。4096 条、200 匹配后截断，翻页也拿不到剩余部分。管线还优先取第一个合成 | P0-A |
| A10 | **复现** [窗口工具](../src/studio-tools.mjs#L38) → [MCP 包装](../src/mcp.mjs#L269) → [Hub](../src/app-hub.mjs#L86) → [严格参数](../src/agent-workspace-view.mjs#L195)。单工程加 mcpTrusted 后五项全失败。指定 project 却在窗口参数层失败。即使直接返回成功对象，也没有 MCP 包装读取的 content。[已有测试](../test/agent-workspace-view.test.mjs#L83)直接调 Hub。此结论限定于窗口适配链 | P0-A |
| A11 | **代码、待验** [原生进程](../src/agents.mjs#L98)可在真实工程工作。受邀草稿的咨询、选区和待应用机制不能覆盖所有原生写入。成功时有 projectVersion 的路径，[编辑器](../runtime/agent-turn.mjs#L146)主要消费 draft。异常或取消时不能假定已收齐实际文件差异。[恢复实现](../src/agent-host.mjs#L123)有先移除后验源的顺序，不能直接当用户撤销 | P0-B |
| A12 | **代码、待验** [会话绑定](../src/agent-sessions.mjs#L88)与[外部启动](../src/agents.mjs#L78)中，普通 terminal 缺原生会话 ID 时，下一轮可能被要求另开对话。Windows [启动配置](../src/agent-catalog.mjs#L312)到 [WSL 路径](../src/agents.mjs#L28)有标记丢失风险，[MCP](../src/agent-mcp.mjs#L9)又按宿主解析路径和可执行文件。未实测 Windows 或 WSL | P0-A、P1-D |
| A13 | **复现** [资源查询参数](../src/resource-query.mjs#L6)（`600814a`）批量条目只留 kind、query。[参考章节](../skills/vidbricks/references/resource-selection.md#L9)描述的材质和排除等丢失。点击音效限定木质、排除金属，直接排名只有木质，通过解析后金属排第一。窗口和工程 MCP 共享此定义 | P0-A |
| A14 | **代码** [取帧](../runtime/observations.mjs#L26)每页最多 8，内联数据另限 1600 万个编码字符，单帧 16,777,216 像素。[video_pick](../src/agent-observe.mjs#L19)固定长边 720，video_frames 可调或裁剪。[工作区对比](../src/author-workspace.mjs#L446)超过 8 张或 12 MiB 报错。[指南](../src/video-guide.mjs#L72)和 Skill 也写死 8。应用的预览图、Agent 收到的图和可访问的源文件必须分开算 | P0-E |
| A15 | **代码与复现** [音频](../runtime/observations.mjs#L175)通常返回 min(300, floor(fps×6)) 帧，30 fps 时为 180。summary 可以覆盖完整区间，不能证明听过。[参考校验](../runtime/agent-scene.mjs#L81)在缺宿主记录时拒绝纯原生观察，填 composition、motion、rhythm 三项文本可通过这一层。另有[版本和素材核验](../runtime/agent-review.mjs#L230)，不代表文字足以通过全部交付检查 | P0-E |
| A16 | **代码** [脚本](../src/author-tools.mjs#L15)列出五类运行方式。[隔离 Python 与 FFmpeg](../src/author-native.mjs#L75)依赖 macOS 以及可识别环境。脚本工作区刷新时[默认复制全部素材](../src/author-workspace.mjs#L141)，定位源文件失败可被略过，但[回包](../src/author-workspace.mjs#L346)仍列出。手动导入有[单文件 1 GiB 等限制](../runtime/media-library.mjs#L10)，格式表与工程视图不一致。这些仅描述 VidBricks 通道，不能推断用户原生终端也不可用 | P0-A、F、P1-B |
| A17 | **复现** [video_compute](../src/scene-compute.mjs#L13)是受限数据表达式。[video_patch](../src/scene-patch.mjs#L6)可改 scale、text，直接改 scaleX、scaleY 报不支持，尽管[实例与键](../src/key-edits.mjs#L2)含轴字段。局部键更新只能改已有帧，移除、资源换型、模拟事件等经常要走源码。还可使用 work/ 脚本与文件编辑，不能概括为 Agent 无法编程 | P0-F |
| A18 | **代码** [候选检查](../src/agent-task.mjs#L114)遇到 issue 抛错，[检查点](../runtime/agent-turn.mjs#L45)在无 next 或有 issue 时移除。work 文件、未通过交付的草稿、已验证可应用版有不同生命周期。复原要求基线相同。可选[自动观察循环](../src/agent-turn-loop.mjs#L6)默认 3、上限 8，未启用时不循环，不是模型工具次数上限 | P0-B、D |

## 手调、续改和交付

| 编号 | 现状、后果与证据 | 对应工作 |
| --- | --- | --- |
| M01 | **复现** 活动预告与摄影教程从空白建稿，用户手调标题后让 Agent 只改标签。studio_preview、video_patch 保留标题，未选区时重交旧 scene.json 的 video_write 让候选标题回退，有选区时拒绝越界。见[完整对照](product-principles.md#同一句仅修改标签用户改过的标题还在吗)、[首次暂存](../src/live-production.mjs#L249)、[覆盖值处理](../src/authoring-session.mjs#L89)和[替换](../runtime/src/story.mjs#L187)。已复验候选，未应用到用户原片 | P0-B |
| M02 | **复现** [关联轨道合并](../runtime/src/linked-tracks.mjs#L183)无匹配轨道与范围时可整场替换。同 ID 场景缺 production，已有 1 个 variant 变为 0，[覆盖冲突](../runtime/src/manual-edits.mjs#L70)为空。变量、画幅、语言及独立组合也保存在这一结构。另测旧工程无来源标记时单轴 scalesX/Y 丢失有属性差异却无冲突，有标记可识别 | P0-B |
| M03 | **复现** [锁定比较](../src/external-edits.mjs#L10)未覆盖 regions。锁定标题后仅增加一个时段的文字覆盖，protectLayers 和 validateProject 通过，propertyChanges 显示区间文字变化。反方向，[无法判断影响的源码](../src/external-edits.mjs#L42)在存在任意锁时可能整项被挡。应计算依赖与生效区间，未知影响留独立候选 | P0-B |
| M04 | **复现** [精修操作](../runtime/src/guard.mjs#L128)（`f734262`）用播放头基准生成整段覆盖。已有 [20,40) 位移 [55,75]，播放头 15，仅让 [10,30) 向右 8，重叠区得到 [8,0]，正确值是 [63,75]。未点名的 Y 也被改掉 | P0-C |
| M05 | **复现** 在[烘焙](../runtime/src/bake.mjs#L86)（`15be2cb`）固定统一缩放 100% 后合并同 ID 的 200% 新轨，掩码仍为 scale，保留的新轴值让 [layerFrame](../src/layers.mjs#L305) 的最终比例从 1 变 2。[对话框](../runtime/src/editor/track-dialog.mjs#L19)只提供 x、y、scale、opacity | P0-C、P1-C |
| M06 | **复现** [曲线批改](../runtime/src/editor/keyframes.mjs#L32)三键仅选中间键，未选键缺可选轴，改 scaleX 或 scaleY 返回 undefined，改 x 正常。[保护层](../runtime/src/guard.mjs#L10)与[持久化字段](../src/layers.mjs#L27)也不一致，单轴保护不能写入。要联查曲线、数值框、协议与重开 | P0-C |
| M07 | **代码** [素材面板](../runtime/src/editor/library-model.mjs#L56)要有兼容槽和有效控件，跨图像和视频换源依赖视觉槽。[绑定检查](../runtime/agent-bindings.mjs#L44)拒绝隐藏素材路径和未开放的绑定。复杂绘制允许存在，但封在程序里的内部文字、运动、形状不能因此认定可手调。现有[控件实测](../runtime/control-audit.mjs#L197)有价值，默认时刻与试值有限，条件控件要补实际触发范围 | P0-F、P1-C |
| M08 | **代码** [烘焙与回写](../runtime/src/bake.mjs#L62)对跨镜循环、多个源帧落到同一展示帧等有拒绝分支。[片段提取](../runtime/src/rule-module.mjs#L33)对位移、缩放、显示偏移等有不可表示项。保留“不做有损猜测”的保护，增加独立覆盖、带源副本和可逆转换 | P1-C |
| M09 | **复现** [版本预检](../runtime/src/preflight.mjs#L33)（`1c6ce23`）中，母版改价格后 projectView 返回 1 处冲突，inspectEdition 返回 0。仅在 [15,30) 换成缺件，full 预检仍返回 0。[导出快照](../runtime/host.mjs#L79)又会读备选项，未用备选缺失也可能影响交付。后者待实际导出验证 | P0-C |
| M10 | **代码** [编辑器应用](../runtime/src/editor/assistant.mjs#L276)、[窗口直接应用](../src/live-production.mjs#L213)、[工程提案](../src/mcp.mjs#L210)的确认、检查点与保存含义不同。mcpTrusted 可跳过读提案步骤。窗口应用返回 saved:false。不能以“工具调用获准”推断“用户批准覆盖”，也不能让用户为同一项反复确认 | P0-B、D |
| M11 | **复现** 同一父组有两行文字，只选署名。[scopeFor](../runtime/src/guard.mjs#L44) 对普通组只允许署名，对 vb-part、vb-free 加入[组件根](../src/layers.mjs#L418)与同级标题。向 proposal 提交“修改标题文字”，普通组返回越界，后两者均生成已改标题的候选。这个对照停在精修函数。整体拖动是合理默认，不能由此授权改兄弟文字 | P0-B、C |
| M12 | **代码** [批注汇总](../runtime/src/editor/notes.mjs#L450)遇到预览要求先采用或退出，难以直接就候选汇总反馈。[共享参数](../runtime/src/editor/custom-parts.mjs#L44)遇到锁定实例会要求先解锁。[组件导出](../runtime/src/portable-part.mjs#L14)对外部锚点、事件和固定素材有不可独立复用的分支。需要保留候选身份、未锁实例独改和带依赖的复用选项，不能自动解锁或拆断关联 | P1-C |

### 容量与速度

| 编号 | 已确认的边界 | 处理方向 |
| --- | --- | --- |
| S01 | **历史** 该次两轮实机共 108 次 MCP 调用，77 成功、31 失败。出现过 8 次错误区间、5 次版本冲突、8 次 video_pick 遭遇不完整原生工程。还涉及图层、应用及脚本。请求 12、10 帧，客户端观察仅见 8、8。1770 帧音频请求当次只分析 180 帧。调用与可见结果必须分开核对 | 区间误解、版本和观察回包属宿主可修问题。生成的工程不完整、脚本错误也有 Agent 输入因素。不能把这 31 次全部归给任一方 |
| S02 | **历史** 扣除用户等待约 40 秒后，两轮约 1410 秒。MCP 累计约 19.3 秒，含失败约 4.1 秒。91 次外层调用约 229 秒，已包含内层耗时。首次原片图约 63 秒，首次可见工作稿画面约 1048 秒。12 次长 replace 发出前的间隔合计约 468 秒，另有 25 次提案读取、11 次取指南 | P0-F、P1-A。先消除错误和整段重发。间隔包含生成、调度与等待，不能把它全部算作模型推理或预计节省时间 |
| S03 | **测量** 本机 60 层、640×360、30 fps，任务通道同 8 帧两次批量约 0.56、0.62 秒，逐帧约 2.40、2.48 秒。单次补丁约 56–58 ms，整体验收约 0.89 秒。[每次观察](../runtime/observations.mjs#L266)有重新枚举、整源读取和摘要，[浏览器](../scripts/render/browser.mjs#L67)和音频解码有冷启动成本 | P0-E、P1-B。两次本地样本只用于定位，无跨平台百分位结论 |
| S04 | **测量** 本机 320 MiB 合成工程创建快照约 1.21 秒，另有约 172、145、166 ms 的摘要与扫描阶段。64 MiB 对应约 103、35、31、37 ms。[宿主遍历](../src/agent-host.mjs#L62)逐文件整读，内部目录排除项与实际 turns 路径需核对。[脚本工作区](../src/author-workspace.mjs#L294)和[历史](../src/author-history.mjs#L43)还有编码和整写成本 | P1-B。不能用逻辑副本大小推断实际磁盘占用，不能删掉安全快照来换速度 |
| S05 | **测量与代码** 文件通道空往返中位数约 60 ms。[宿主](../src/agent-channel.mjs#L100)和[调用方](../src/agent-tool.mjs#L47)轮询。媒体同时出文件和 base64，[工具](../src/agent-tool.mjs#L72)与[桥接](../src/studio-task.mjs#L69)可重复序列化。[窗口](../src/app-hub.mjs#L99)忙时直接拒绝并发。各端可见文本增量和进度不一致 | P1-A、B。并行同一不可变版本的读，按依赖排写，取消过时任务 |
| S06 | **代码** [场景预算](../runtime/src/creation-limits.mjs)有 4096 层、12 万键、1800 秒、108000 帧、96 镜头探查量。[工程数据](../src/project-size.mjs)2400 万字节。[绘制](../src/authoring-session.mjs#L66)单文件 256000 字节、64 个、合计 150 万字节。另有[区间 120 段](../runtime/src/creation-impact.mjs#L462)、[组合单批 5000](../runtime/src/matrix.mjs#L9)等不同层级限制 | P0-F、P1-B。区分格式能力、单次资源预算、显示摘要和真实总量，不能把探查量叫作总镜头数 |
| S07 | **代码** [工作区](../src/author-workspace.mjs#L369)报告脚本时长 30 秒、脚本 2 MiB、查看单图 8 MiB 等。[隔离进程](../src/author-native.mjs#L110)另有 2048 文件、单文件 64 MiB、合计 128 MiB、输出 1 MiB 等限制。[JS](../src/author-js.mjs#L306)有独立启动、静态模块及 I/O 预算。[匹配素材](../src/agent-draft.mjs#L49)只取前 120 个推荐 | P0-A、F、P1-B。提供流式读写、代理、后台任务、资源预算协商以及查全入口。推荐数量不等同于整个素材库 |

历史数据来自用户指定的那次实机对话，未把原素材、私有日志和会话凭据写入仓库。当前源码已改过区间、版本提示、任务绑定、直接按路径取帧和音频汇总，仍需在预定发布物中重验。

## 离线复核

macOS，Node v24.22.1，工作树本次选取的离线回归 **428 项通过，0 失败，0 跳过**。该数字仅指下列命令，不含上面的临时反例。使用已准备好的依赖和独立本地渲染器，zsh 或 bash 运行。

```sh
node --import ./runtime/test/offline-environment.mjs --test --test-concurrency=3 test/agent-*.test.mjs test/author-*.test.mjs \
  test/client-plugins.test.mjs test/context-budget.test.mjs test/integration.test.mjs test/tool-registry.test.mjs \
  test/turn-context.test.mjs test/native-agents.test.mjs test/mcp.test.mjs test/app-hub.test.mjs \
  runtime/test/creation-{entries,fidelity,verification,autonomy,parity,design-review,design-parity}.test.mjs \
  runtime/test/requirement-evidence.test.mjs test/native-draft.test.mjs \
  runtime/test/creation-{flow,context,intent,repair}.test.mjs runtime/test/creative-freedom.test.mjs \
  test/{cross-entry-registry,external-layers,layers,scene-compute,skill,skill-compat,skill-manifest}.test.mjs \
  runtime/test/{control-audit,editions,guard,linked-tracks,manual-edits,object-tracks,resource-selection,rule-engine,sound,creation-author-decisions,creation-delivery,creation-recovery,creation-capabilities}.test.mjs
```

A10 可在仓库根直接复核。只调用内存适配器，不连接运行中的窗口。每行依次输出不加包装、加窗口 MCP 元数据、再显式选择工程的结果。`ok/false` 表示有普通对象却缺少 MCP content。修复后还须走一次完整客户端请求与回包。

```sh
node --import ./runtime/test/offline-environment.mjs --input-type=module <<'JS'
import path from 'node:path'
import {callWindow} from './src/studio-tools.mjs'
import {createHub} from './src/app-hub.mjs'

const cases = {
  project_context: {}, project_list: {}, project_assets: {},
  project_read: {path: 'src/art.tsx'}, project_search: {query: 'export'}
}
for (const count of [1, 2]) {
  const studios = new Map()
  for (let i = 0; i < count; i++) {
    studios.set('local' + i, {ready: true, project: {id: 'p' + i, root: path.resolve('starter')}})
  }
  const hub = createHub(studios)
  for (const [name, data] of Object.entries(cases)) {
    const answers = []
    for (const mode of ['direct', 'trusted', 'explicit']) {
      const metadata = mode === 'direct' ? {} : {mcpTrusted: true}
      const input = mode === 'explicit' ? {project: 'p0', ...data} : data
      const request = (method, args) =>
        hub.dispatch({method, ...args, ...metadata}, AbortSignal.timeout(5000))
      try {
        const result = await callWindow(request, name, input)
        answers.push('ok/' + Boolean(result.content))
      } catch (error) {
        answers.push(error.issues?.[0].keys?.join(',') ?? error.message)
      }
    }
    console.log(count, name, answers)
  }
}
JS
```

M11 也可在内存中复核。固定两行文字和同一选区，仅变更父组类型。输出依次是组类型、计算范围、越界对象和候选中的文字覆盖。此处检查选中第一个子项时能否修改第二项，不执行写盘。

```sh
node --input-type=module <<'JS'
import fs from 'node:fs'
import {scopeFor, proposal} from './runtime/src/guard.mjs'
import {schema} from './runtime/src/schema.mjs'

const manifest = JSON.parse(fs.readFileSync('./starter/vidbricks-project.json', 'utf8'))
const base = manifest.compositions[0]
const textLayer = base.objects.find(row => row.component === 'Title')
for (const family of ['group', 'vb-part-example', 'vb-free-example']) {
  const group = {id: 'root', name: 'Root', group: true, component: 'Group',
    family, from: 0, to: base.duration, pivot: [30, 30]}
  const children = ['credit', 'name'].map(id => ({...textLayer, id, parentId: group.id}))
  const scene = {...base, objects: [group, ...children]}
  const doc = {manifest: {...manifest, compositions: [scene]}, values: {}}
  const scope = {kind: 'selection', ids: [children[0].id]}
  const edit = [{id: children[1].id, op: 'text', value: 'changed'}]
  const result = proposal(schema(doc.manifest), doc, scene.id, 0, scope, edit)
  console.log(family, scopeFor(scene, {}, scope, 0).ids, result.outside,
    result.next?.values?.content)
}
JS
```

其他复验按表中输入与对照重做。对照失败后追加新的独立题材和跨入口验证，禁止把反例原句加进运行时词表，或在测试中把当前错误固化成期望行为。
