# 在 VidBricks 中使用自己的 Agent

点「Agent」选择日常使用的客户端。没有指定时保持未选择。当前对话的选择只影响这次对话。点「设为首选」才会把它设为这台机器上新任务的默认连接，可随时取消。首次使用无需安装 VidBricks 专用 Agent，也无需把密钥或登录凭据交给 VidBricks。手动编辑、渲染和导出可以独立使用。

内外 Agent 的能力对齐、主机发现、项目迁移和选区上下文遵守[内外 Agent 能力对齐与可迁移协议](agent-parity-v1.md)。

## 透明代理契约

VidBricks Agent 的执行边界固定为原生 Agent、默认 VidBricks Skill、规范化工程上下文和统一任务工具通道。宿主保留用户原始要求的原文顺序，不把创作意图改写成宿主自定义的任务提示，也不替原生 Agent 选择模型、推理策略、会话记忆或供应商能力。创作工具、项目资源视图、运行时和权限档位由[内外 Agent 能力对齐与可迁移协议](agent-parity-v1.md)的 Runtime Profile 统一约束。

- 每个创作回合自动加载 `skills/vidbricks/SKILL.md`。Skill 同时写入本轮通道的 `SKILL.md`，通过 `vb.mjs skill` 可再次读取。
- 当前合成、画布、选区、版本、素材索引和工作面只从同一个规范化上下文生成。上下文写入本轮通道的 `context.json`，通过 `vb.mjs context` 读取。
- 所有客户端使用相同的 `vb.mjs` 请求协议和同一份 `catalog.json`。原生桌面客户端的通道目录位于绑定工程的 `.vidbricks/agent-turns/`，避免桌面沙箱无法访问系统临时目录。
- Codex app-server 启动和续接时都用本轮临时凭据绑定 `vidbricks` MCP。直接调用工具与通过 `studio_task`、`vb.mjs` 调用共用同一份未保存草稿、观察记录和选区。任务结束后凭据失效，不能切换到磁盘工程继续写入。新会话还会把 Skill 放入原生 `developerInstructions`。
- `agentHost` 表示宿主提供的功能。原生客户端决定沙箱和审批策略。握手返回的策略记录在 `nativePermissions` 中，未知值保留为空。需要额外权限时仍按原生流程申请。
- 宿主只在回合开始读取一次当前工程上下文，并把用户选区、播放头、标注、引用和设置写入 `context.json`。Agent 是否调用 `video_begin`、何时绑定规格或素材、如何观察和修订，都由 Agent 根据原话和 Skill 自主决定。工具在执行时仍校验工程版本、范围、锁定和参数，不能把旧画布、旧版本或旧选区拼接进当前修改。
- 透明代理禁止宿主预先调用 `video_begin`，禁止预读并强制复用素材，禁止注入改写后的创作提示。设计确认和交付验收之外，宿主不规定工具调用顺序。用户明确选择的素材、锁定、选区和标注仍作为上下文与工具权限边界传入。
- 宿主可以提供权限、暂存、预览和撤销能力。原生 Agent 仍负责分析、创作、观察和决定修订路径。任何通用能力修复都要跨题材、跨工程和跨入口验证。

这份契约适用于 Codex、Claude、ACP、Pi 以及外部交接。客户端的登录和传输协议可以不同，创作能力由 Runtime Profile 统一约束，用户要求、Skill、上下文语义和工具请求语义保持一致。

## 回答问题与补充要求

Agent 在创作中提问时，在发起任务的对话里选择或输入答案，点「回复」。从批注、批量制作、素材整理或提取效果发起的任务，在原面板内回复。表单在发送前可以修改。请勿在表单里填写密码、密钥或支付凭据。任务取消后，旧问题不能再提交。

| 连接方式 | 编辑器如何处理 |
| --- | --- |
| [Claude Code](https://code.claude.com/docs/en/agent-sdk/user-input) | AskUserQuestion 按原顺序逐题收集单选、多选和自填答案。取消任意一题会取消整组。支持简单 MCP 表单。工具授权可按客户端提供的规则选择范围，允许一次不会记住。 |
| [Codex](https://developers.openai.com/codex/app-server/) | 保留题目和选项说明。问题允许自填时显示「其他」。不在会话里收集标为私密的答案。支持两种 MCP 表单封装。命令、文件和网络审批保留客户端给出的选项与作用范围。 |
| [ACP](https://agentclientprotocol.com/protocol/v1/elicitation) | 支持当前会话内的简单表单，包括文字、数字、布尔和枚举选择。具体取决于客户端是否发出请求。未声明 URL 模式支持。 |
| [Pi](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/docs/rpc-extension-ui.md) | 在对话里选择、输入、修改预填的多行文字。问答插件提供结构化题目且与 RPC 请求匹配时，显示单选与复选框。匹配失败时沿用插件原始输入方式。超时后停止接收答案。 |

同一组多题可用「上一步」改选，在「核对回答」里点任一题返回修改。点「确认提交」后才发送。根据答案产生的新问题会另起一组。普通确认和权限请求均在对话里处理。Pi 的确认协议只提供布尔值，界面依据请求措辞区分明确授权和普通确认，具体操作以原文为准。

「排队发送」会保留下一条消息的选区、附件和帧，在当前任务完成后发送。执行中即时追加仅支持文字，收到原生回执后才记录。发送失败时保留原消息。如果已经在写下一条，失败消息会单独留在队列里。核对会话后再决定是否重发。

在输入框里粘贴或拖入 PNG、JPEG、WebP，或点「＋」里的「附加图片到消息」。可以只发图。原图按添加顺序交给客户端，另附的工程帧排在最后。「附图可选」允许客户端通过任务工具 `request` 取回原图，具体取决于连接能力。要求图片随正文送达时，请选「必须随正文发送」。发送状态和取回次数都不能证明模型看过图片。

VidBricks 的工程会话记录不保存临时附图的原始字节，原生客户端可能另存会话内容。需要长期保留图片时，可在发送前点开缩略图，选择「转为工程素材引用」。消息、工程数据和编码后的图片共用本地请求容量，超出时可分次发送或导入工程素材。

- Codex 和 Pi 显示「追加到本轮」。[Codex app-server](https://developers.openai.com/codex/app-server/) 按当前会话和轮次发送并检查返回的轮次 ID，Pi 使用原生 steer。
- Claude Code 在检测到[消息 ID 回执](https://code.claude.com/docs/en/agent-sdk/typescript#user_message_uuids)后开放「追加到会话」。客户端可将输入合并到当前回复，也可随后单独回复。未提供消息 ID 列表的客户端使用排队发送。
- ACP 按连接协商版本。[v2 预览协议](https://agentclientprotocol.com/protocol/v2/prompt-lifecycle)在运行时开放「追加到会话」，客户端可立即插入或稍后处理。消息插入和任务结束分别判断。[v1](https://agentclientprotocol.com/protocol/v1/prompt-turn) 保留排队发送，恢复原会话后再发下一条。

[ACP 工具审批](https://agentclientprotocol.com/protocol/v1/tool-calls)展示客户端给出的选项及其作用范围。「允许本次」和「拒绝本次」只影响本次操作。「允许并记住」和「拒绝并记住」会把相应选项交给原生客户端保存，范围和有效期由原生客户端决定。关闭或取消不会代选持续选项。

## 在对话中确认设计稿

只读咨询和分析可直接回答。默认由 Agent 自主创作并提交候选。用户要求先审图时，Agent 先在临时工作区试作，在当前对话里直接展示多张不同的 PNG 或 JPEG 设计图。编辑器将「退回修改」和「确认设计稿」放在图片下方，退回时可以附上修改意见。全部图片加载成功后才能确认。只有当前一组可以操作，退回、取消和未回复都不会启动改稿。

用户确认方向后，Agent 自主决定风格、分镜、制作方法和工具，不要求选择创作模式。交付前按已确认的目标核对本版画面、变化及相关混音。改变设计方向要重新出图并确认，调整实现要复验新版本。详见[创作与验收](ai-creation-v1.md#实际输出验收)。

手动交接或外部 MCP 收到 `awaiting_user` 后，由客户端在原对话显示全部图片并等待明确同意，再用 `video_workspace` 的 `acknowledge` 和本次 `designRevision` 转达。宿主可以核对版本，无法独立验证外部对话里的同意。独立交互终端通过临时文件提供图片，用户查看后在终端答复。

## 选择连接方式

如果希望和某个正在使用的 APP 或终端会话完全一致，请选择「Agent APP / Terminal」。外部 Transport Adapter 会读取本轮 `target.runSpec`，准备同一工作区、cwd、PATH 和 App Bridge。工程配置了可解析的 launcher 时会自动启动完整 Runtime，未知 APP 仍需要把交接内容粘贴到原窗口。

| 希望保留的体验 | 使用方式 | 可以确认的边界 |
| --- | --- | --- |
| 当前终端或 APP 中已打开的原会话、插件、上下文和交互 | 选择 Agent APP / Terminal。可启动的 Transport Adapter 自动带入 Host Runtime，未知 APP 把交接内容粘贴到该会话，任务结束后在原窗口取回工作稿 | 由你确定实际接收消息的会话。客户端需能运行本机命令，或通过已连接的窗口工具读取和修改草稿 |
| 直接在 VidBricks 发消息，在原生客户端中执行 | 选择已安装的客户端和具体路径，可检查连接、选择或填写客户端支持的会话 ID | 调用该安装提供的协议。登录、原生工具、模型、权限和会话可用性由客户端决定。桌面专属功能、交互式扩展和当前终端的未导出变量可能只在原窗口可用 |
| 全程留在自己的 Agent 中操作编辑器 | 在原客户端配置应用 MCP 或使用命令行、Node 插件 | 由原客户端执行。用 `studio_selection` 读取当前点选，不用向它描述组件名 |
| 在原客户端制作磁盘工程 | 使用工程 MCP 或直接调用 CLI | 工作对象是绑定的工程目录。如需未保存的窗口修改，请使用窗口连接 |

仅有云端对话且无法访问本机时，可以手工交换要求与文件。它无法执行本机工作区命令。交接包含当前要求、选区及本轮有效的本机调用方式，请只发给你信任的客户端。交接时保持任务打开，取消或取回后本轮临时工具失效。客户端自行操作文件时遵循它的原生权限，直接写磁盘的内容不经过编辑器的预览和撤销。

## 把点选直接交给正在用的会话

### 外部 Transport Adapter

外部交接请求首次返回时包含 `target.runSpec` 和 `target.transport`。Adapter 必须通过 `src/agent-transport.mjs` 的 `prepareAgentTransport` 或 `launchAgentTransport` 消费这份数据。

- 工作目录使用 RunSpec 的 `hostCwd`，并校验它位于 `workspaceRoot` 内。
- 环境变量由 Host 生成，包含 RunSpec、工作区和 App Bridge 会话变量。
- 启动参数使用 RunSpec 的 Runtime 参数，禁止重新读取 shell profile 或拼接 shell 文本。
- App Bridge token 只进入子进程环境，不拼入可复制的 Prompt 或 UI 文案。
- `Agent APP / Terminal` 没有明确启动器时，`target.transport.launchable` 为 `false`，保留人工交接流程。
- `terminal` launcher 不会走 ACP、Claude、Codex 或 Pi 的 JSON 协议适配器。VidBricks 会用 `shell:false` 自动启动未知进程，注入同一 cwd、PATH、RunSpec、Bridge 和 `VIDBRICKS_AGENT_HOST_REQUEST_FILE`。请求文件格式见 [`agent-runtime-request.v1.schema.json`](schemas/agent-runtime-request.v1.schema.json)。进程可以读取请求文件、调用 App Bridge，或使用本轮 MCP ticket。
- `terminal` launcher 可以把完成结果原子写入 `VIDBRICKS_AGENT_HOST_RESULT_FILE`，格式见 [`agent-runtime-result.v1.schema.json`](schemas/agent-runtime-result.v1.schema.json)。结果有效时 VidBricks 自动结束本轮并取回已暂存工作稿。
- `terminal` launcher 的 stdout/stderr 不会被解析成模型回复，也不会伪造模型、会话或媒体能力。未写入有效结果时，VidBricks 回退到现有外部交接流程。
- 工程可以在根目录保存 [`vidbricks-agent.json`](schemas/agent-launcher.v1.schema.json)。它只允许记录 `acp`、`claude`、`codex`、`pi` 或 `terminal` 模式、PATH 命令或工程内相对入口和参数，不记录绝对路径、密钥或登录信息。
- 启动时优先解析工程内 launcher，再扫描当前主机已安装的原生 Agent。工程从另一台电脑下载后，`codex`、`claude` 等 PATH 命令会按新主机的实际安装位置重新解析，解析失败时显示缺口并保留手工交接，不会伪造可用状态。
- 编辑器中的「配置工程 Launcher」和 CLI `vidbricks agents launcher set` 写入同一份工程文件。用户可把它提交到开源工程，也可以删除它完全依赖本机发现。

例如，选中画布上的一个价格标签并输入“能否让它弹出来，落下时轻一点？”。选「Agent APP / Terminal」发送，再按原会话的能力选用以下任一方式。

- 已连接 VidBricks MCP 时，点「复制 MCP 短指令」并粘贴到目标会话。它包含本轮临时凭据。原客户端通过 `studio_task` 的 `request` 读取要求、点选和附图，通过 `skill` 读取本轮制作规范。无需在对话里查找或输入组件名。应用 MCP 和绑定到同一工程的工程 MCP 均可使用。
- 能执行本机命令时，复制完整交接内容。它包含临时命令和本机路径。有附图时可以一并下载发送。需要依赖当前终端的别名、环境变量、插件或正在运行的上下文时，直接在原窗口处理。
- 用户可在原客户端继续讨论、观察和试改。缺少关键规格时 Agent 先提问。需要审图时先展示设计稿并取得确认。通过 `studio_task` 交接的客户端只提交候选，由发起任务的编辑器取回并应用。取回后再次修改可把新指令粘贴到同一会话。短指令和完整命令都只用于当前任务，不要公开分享。

例如，收到短指令的客户端可以按需调用以下工具。把 `ticket` 替换为本轮给出的值。

```json
{"ticket":"<ticket>","tool":"request"}
{"ticket":"<ticket>","tool":"skill"}
{"ticket":"<ticket>","tool":"list"}
{"ticket":"<ticket>","tool":"help","args":{"name":"studio_preview"}}
{"ticket":"<ticket>","tool":"video_pick","args":{"source":"draft","frames":[25]}}
```

交接窗口会显示通过本轮工具取回的最近画面、写入次数和错误情况。你可以继续在原会话里讨论、取帧和试改。计数只反映工具实际返回的结果，无法判断模型是否注意到了画面中的问题。

以上是独立示例。选帧和工具顺序由 Agent 自行决定。同一凭据访问同一份工作稿，包括尚未保存的手调。项目内 MCP 的工具权限来自本轮 brief，已经发起的设计稿审阅仍需用户明确确认。工程外路径和发布动作需要单独授权。取消交接或取回工作稿后，旧凭据失效。

## 点选、整片与追改

- 选中组件、组或区间后描述需要的改动。上下文包括当前合成、画布、播放头、选中实例的 ID、名称、父级、时间和锁定信息。已有多个窗口时需选定目标。当前草稿可包含尚未保存的手动编辑。
- 整片制作可以传原始要求、素材和参考。选区与整片共享观察、脚本、源码、预览与纠错工具。分镜、分层方式、观察时机、选帧、制作顺序、是否先绑定任务和修订次数由用户和 Agent 决定。画布参数可由工程、要求或场景提供。工具会校验格式、范围、锁定和版本冲突。
- Agent 可以查询 `video_task`、`studio_layers`，用 `video_pick`、`video_frames`、`video_audio` 或工作区回看原稿和当前候选，也可以自己写脚本。工具清单和帮助按需查询。参见[工作区示例](../skills/vidbricks/references/workspace.md)。
- `video_run` 读取当次的 `project/task.json`、`project/manifest.json`、`project/values.json` 和 `project/drawings/`。可将选区操作写入 `work/` 的 JSON 文件，并通过 `studio_preview` 的 `workFile` 提交。独立窗口调用可向脚本、源码、观察和校验工具传入同一个 `candidate`。任务内默认使用最新版本。生成的声音随未保存的候选试听，在保存工程时写入。
- 从原生终端使用 `vidbricks app tools` 列出所有窗口工具。用 `vidbricks app help video_pick` 查看参数，或用 `vidbricks app video_pick -` 从标准输入传入 JSON。Node 插件的 `studio.tools()` 和 `studio.tool(name, args)` 提供相同的接口。先通过 `vidbricks app selection` 取得工程 ID 和窗口 ID。
- 通过任务工具写入的候选可以继续修改。验收后应用项目内 MCP 候选时先保存可恢复版本。放弃整片候选再试时，可以给 `video_discard` 加上 `keepWork: true`，保留要求、工作文件和观察记录。窗口中的应用可撤销，保存才更新工程文档。工程 MCP 提交到绑定目录。CLI 的 `generate` 输出新工程。合成修改用 `sceneRevision`，工作文件比较用 `fileRevision`，独立工程应用用 `proposalRevision`。按需查看提案详情，传入精确版本可直接应用。编辑器内只确认应用时沿用当前预览，由用户应用，找不到原版时不得重建后代为应用。
- 追改时保留原连接与原生会话指针。更换安装、切换客户端或遇到无法续接的会话时，请选回原环境或新建对话。删除 VidBricks 的对话记录不会删除原客户端的会话。迁移到另一台电脑后，只有展示记录的旧对话需要重新关联原生会话，或交给原窗口继续。没有可用的原会话时可以新建对话。VidBricks 不会自动改用新电脑上的首选项。

效果提取、翻译等单项操作也可以自行选择客户端。需要返回指定结构时，使用原窗口交接请把原会话返回的结果粘贴到回复框中，再点「完成并取回」。

## 发现与手动连接

在「插件与工具」检查可用的安装，或运行 `vidbricks agents list` 查看本机结果。发现只读取本机路径和安装信息。发现程序文件不能证明已登录、原生协议可用或模型有额度。同名的不同安装可以按路径区分。连接检查会启动选定的程序，客户端本身可能联网或加载扩展。只检查可信的安装。

| 客户端 | 直接连接协议 |
| --- | --- |
| Claude Code | stream-json |
| Codex | app-server |
| Gemini CLI | ACP，启动参数 `--acp` |
| OpenCode | ACP，启动参数 `acp` |
| Pi | RPC |
| 其他提供 ACP 的可执行程序 | 自定义绝对路径和该版本所需的启动参数 |
| 未知 Agent APP / Terminal | `terminal` launcher。由 VidBricks 启动进程并注入 Host Runtime，进程通过工作区、App Bridge 或本轮 MCP ticket 工作 |

在终端中可用下列命令管理连接。把 `<id>` 换成列表中的连接标识。指定默认值是可选的。连接缺失、会话不匹配或协议不支持时会提示，绝不代选另一个程序或模型。

```text
vidbricks agents list
vidbricks agents use <id>
vidbricks agents clear
vidbricks agents check <id>
vidbricks agents sessions <id>
vidbricks agents launcher set --protocol codex --command codex
vidbricks agents launcher set --protocol terminal --command my-agent-app
vidbricks agents launcher clear
vidbricks agents link <id> --protocol acp --path "<绝对路径>" -- <启动参数>
vidbricks agents unlink <id>
vidbricks studio --agent <id>
vidbricks generate ./output --agent <id> --prompt "制作一段原创短片"
```

- macOS 从 Finder 打开时的 PATH 可能与终端不同。可指定安装的绝对路径，保留原客户端设置。依赖 shell 函数、别名、临时环境或特定启动脚本时，请直接交给该终端。
- Windows 可以选择原生可执行文件或受支持的 npm 安装。路径含空格时请加引号。任意批处理或 PowerShell 文本不会被当作启动命令执行。自定义路径应指向实际程序或受支持的 JS 入口。
- 在 Windows 上连接已有 WSL 环境时，可用 `vidbricks agents link linux-agent --protocol acp --wsl Ubuntu --path /opt/my-agent/bin/agent -- acp`。示例的发行版、程序和参数均需按实际环境替换。需能从该发行版访问工程和本轮临时目录，并提供 `wslpath` 和运行工具所需的 Node.js。启动时按目标发行版转换路径。
- 自定义连接及首选项保存在用户本机。工程 launcher 另存为工程根目录的 `vidbricks-agent.json`，只保留可迁移描述。请勿在启动参数中填写密钥。VidBricks 不安装或更新第三方客户端，不改写原客户端的全局配置、MCP、Skill、账号或模型默认值。原生客户端自身仍可按其配置读写会话和设置。仅在明确选定时请求模型或推理档位，能力以所用客户端为准。

素材整理只在能够识别安装时复用分析结果。切换 Agent、切换安装位置或交给原有 APP / 终端时，旧结果不会替新客户端作答。收到格式无效的结果时，界面会显示错误，由你决定是否重试。

## 已有本地服务的接入方式

- `/agents` 读取本机连接。启动时传入 `agent` 和对应的 `agentIdentity` 可防止不同安装被误用。通过 `/submit` 传 `interactive: true` 时，发起窗口从 `/state` 的 `questions` 取得 `job` 和 `question`。通过 `/answer` 回传 `job`、`request`（即 `question.id`）和 `value`。普通确认用布尔值，`decisions` 返回所选选项 ID，单选或输入用字符串，复选用字符串数组，`pages` 按题序返回答案数组，取消用 `null`。只接受原发起窗口的答复。
- `question.design === true` 时，在当前对话中展示 `question.images` 的全部图片和 `question.detail`。确认传 `true`，退回传 `false`，附带意见可传 `{approved:false,feedback:"修改意见"}`。只有布尔值 `true` 能确认。
- `/refine/suggest` 的属性精修仍返回 `values`。涉及清单或绘制源码的修改返回 `kind: "project"`、`jobId` 和 `next`。用 `/proposal` 查看变更。应用与撤销均需核对当前版本。仍处于相同版本时可以传 `reverse: true` 撤销。

## 排查没有进展的任务

先检查客户端是否在等待权限、输入、渲染或交接。可查看客户端报告的进度、最近的工具结果、工作稿版本和实际画面。重复观察本身不会被强制中断。没有新的工具结果也无法单独证明某个模型或客户端空转。需要终止时停止当前请求。未确认的权限请求不会自动放行。模型和原生工具使用可能产生费用，收费由你选用的服务决定。
