# 内外 Agent 能力对齐与可迁移协议

版本：v1

状态：规范性文档

## 目标

VidBricks 的内置 Agent、原生 Agent、外部 Agent、CLI、窗口和工程 MCP 都应遵守同一套能力协议。

用户使用同一个模型、同一条创作要求和同一个项目时，各入口需要拥有相同的有效上下文、项目资源可见性、工具语义、运行时能力和权限边界。输出允许存在模型随机性，不能出现某个入口看不到已授权素材、源码或字体而静默降级的情况。

本协议解决三类问题。

- 内置 Agent 与外部 Agent 使用不同工作区，导致资源发现结果不同。
- 不同入口使用不同的工具目录、媒体传输和 Skill 注入方式，导致思考和修订路径不同。
- 项目迁移到另一台主机后，Agent 路径、凭据或原生会话无法复用。

本协议适用于整片创作、代码视频、组件精修、图层选区、音视频检查、CLI 生成、窗口 Agent、工程 MCP 和外部会话交接。

## 执行状态

已接入的模块仍有跨入口差异。具体见[十二项排查](agent-freedom-audit.md)和[优化方案](agent-freedom-plan.md)。每次开发必须遵守[十条禁令](agent-freedom.md)。检查工具能否使用时，须走完客户端请求、业务处理和客户端收到结果的全过程。

工作区资源视图、统一工具注册表、TurnContext、能力握手和媒体传输均已接入。实际能力仍需按入口复验，尤其要核实本轮加载的 Skill、原生权限、客户端收到的媒体和用户手调后的续改结果。

- 工作区资源视图通过 `project_context`、`project_list`、`project_read`、`project_search` 和 `project_assets` 在内置任务、窗口工具和工程 MCP 中共享项目边界、挂载清单、文本读取、搜索和素材元数据。
- 工具注册表统一记录工具名称、描述、schema、读写属性、权限和入口范围，并拒绝注册表内同名工具的描述或 schema 漂移。
- TurnContext 统一传递项目 ID、合成、版本、帧、范围、图层和组件元数据、批注、引用、附件及权限档位。
- Agent 能力档案记录提示摘要、Skill、工具目录、工作区挂载、模型、推理档位和能力指纹。[运行入口](../src/agents.mjs)先检查本地工具目录、运行时和已知权限，再由各协议在发送正文前[核对全部显式必需项](../src/agent-capabilities.mjs)。缺失与未确认分别记录。工作区写入按客户端实际权限判断，不能用宿主权限补足。工具已注册不代表本轮队列可达。
- [发送记录](../src/agent-delivery.mjs)按次区分未发、已发等待回执、客户端已接收、收件未知与执行失败。图片分别记录随正文发送数量、任务通道取回原件的条件及工具实际返回数量。客户端回执和工具返回都不能证明模型已看过图片。
- 图片和音频桥接结果同时提供统一 inline block 与 CLI 文件回退，MCP 和窗口入口继续只返回经过校验的 inline 内容。
- legacy `video_*` 通过 canonical descriptor 先进入统一工具注册表，再由窗口、任务和工程 MCP 适配。source-only 项目的 `project_list`、`project_read` 和 `project_replace` 也使用同一注册表约束。
- 跨入口回归覆盖 task、window、工程 MCP 和 source-only registry，检查工具描述、schema、权限和 annotations。
- 代码视频管线通过 `src/code-video-pipeline.mjs` 生成共享指纹，统一 runtime entry、依赖声明与工程锁、字体字节哈希、浏览器渲染器、编码器、采样率、声道和解码后端。`runtime/host.mjs`、MCP、工作区视图、原生任务和导出帧管线使用同一份契约。
- 字体通过 `listMedia(...,{fonts:true})` 进入任务、窗口和原生工具的项目资源视图，候选副本会保留依赖锁。

代码视频运行时的契约已接入主要创作和导出入口。`prepare` 会把实际浏览器的版本、SHA-256 和导出编码器身份固定到任务快照，浏览器与编码器启动时会再次核对。运行时 bundle 会记录源码输入清单和组合 SHA-256，帧管线拒绝输入清单漂移。任务通道校验本轮 Skill 正文和清单。这不能证明不同安装目录、客户端与工作树加载了同一份 Skill。Codex app-server 会按回合注入 VidBricks MCP，其他原生协议会明确报告 bridge-only。内置任务支持有界的多轮观察与修订，仍需后续完善所有原生协议的 MCP 注入和默认闭环策略。

## 基本定义

### Agent Runtime

Agent Runtime 是负责模型会话、工具调用、Skill、权限、审批、工作目录和运行时的原生客户端或适配器。VidBricks 界面应作为 Agent Runtime 的前端入口。

### 项目工作区

项目工作区是用户工程根目录及其受控的项目相对文件视图。它包含已批准的源码、绘制模块、素材、字体、依赖锁、渲染配置和工程清单。

### 任务工作区

任务工作区是本轮 Agent 的可写实验空间。它用于生成脚本、暂存文件、渲染样本和检查报告。任务工作区不等同于项目根目录，也不能被工具描述为项目根目录。

### Agent cwd

Agent cwd 是原生客户端启动时使用的工作目录。制作代码视频时，Agent cwd 应指向当前项目根目录，或指向与项目工作区等价的受控工作区。

### TurnContext

TurnContext 是一次 Agent 回合的结构化上下文。它包含原始要求、工程、合成、选区、播放头、时间范围、引用、附件、版本和权限信息。

素材以工程内完整路径关联。`mediaBindings` 记录文件版本、来源和用途。`userRequired` 表示用户明确指定必用。`source` 区分用户、作者与未知来源。`role` 和 `purposeHint` 给出语境提示，不能替用户授权。完整消息按原顺序保留，提示正文避免重复附带原句。可用 `video_task`、`studio_selection` 或刷新后的任务 CLI 核对原句、选择和版本。文件版本用于识别变化，图像、音频回执另核对内容摘要。

`reviewProfile` 随当前任务切换。通用任务可自行查阅专项资料，题材词不会自动开启专项复核。明确换任务时保留用户原话、授权、确认要求和手动编辑。`origins.briefStart` 标识当前要求的起点。专项退出后不再带入旧复核标准。

取帧和取音返回 `receipt=returned`。无法确认的客户端接收、看图和试听状态为 `null`。全幅变化证据按合成、输出版本、视图和时间基准分开记录。缺帧时按提示补取同版画面，独显、裁切和原片可用于其他观察。指纹不能证明作品符合创作意图。

### 能力档位

能力档位描述一个入口实际能做什么。入口必须显示自身档位，不能用受限档位伪装成完整创作能力。

建议使用以下档位。

| 档位 | 能力范围 |
| --- | --- |
| 完整创作 | 项目 cwd、项目文件视图、VidBricks MCP、源码读写分支、代码运行、图片和音频检查、会话恢复 |
| 受控创作 | 项目只读视图、任务工作区、已批准运行时、图片和音频检查、候选应用 |
| 精修兼容 | 图层、选区、关键帧和局部 patch，不能承诺完整代码视频创作 |

## 不可偏离的原则

### 同一有效上下文

“同一个 Prompt”必须同时包含以下内容。

- 用户原始要求
- 系统提示和 Developer Prompt
- 当前 Skill 及其版本 hash
- 当前模型、模型版本和推理强度
- 当前工具目录和工具 schema
- 项目文件清单及文件 hash
- 素材、字体和依赖索引
- 画布规格、播放头、选区和时间范围
- 当前工程版本和会话版本
- 运行时、渲染器和音频管线版本
- 执行预算和审批策略

宿主不得只比较用户输入文本而忽略上述条件。

### 同一权限档位

内置 Agent 和外部 Agent 如果声明同一能力档位，必须拥有相同的读、写、运行、观察和应用权限。

项目文件默认受工程边界保护。任务 brief 界定了项目内工具的操作范围。Agent 自主制作候选。用户要求先审图时，先在临时工作区试作，等用户在对话中确认设计稿后再修改。项目内 MCP 应用前必须保存可恢复版本。工程外路径、导出、发布和分享仍需单独确认。

安全限制应约束文件边界、凭据、网络、依赖和发布动作。它不能静默改变代码视频的创作表达能力。

### 同一工具语义

所有入口从同一份工具注册表生成工具名称、参数 schema、错误结构、版本检查和权限标记。

同名工具不得在不同入口拥有不同的路径语义。例如，`video_read` 不能在一个入口读取任意项目源码，在另一个入口只能读取 `scene.json` 和 `drawings/`，除非入口明确报告能力差异。

### 同一媒体传输

`video_pick`、`video_frames` 和 `video_audio` 的返回内容在所有入口必须保持同一语义。

- 图片应以 Agent 可直接消费的 image block 返回。
- 音频应以 Agent 可直接消费的 audio block 返回。
- 如果某个协议只能返回文件路径，必须同时提供统一的读取工具和读取说明。
- UI 显示过画面不能代替 Agent 实际收到画面。

### 不静默降级

入口缺少项目文件、依赖、字体、图片输入或运行时能力时，必须返回明确诊断。

禁止出现以下行为。

- 看不到素材时自动使用相似素材而不报告。
- 缺少依赖时静默改写成简单动画。
- 无法读取组件源码时重新生成一个同名组件。
- 没有图片输入能力时把 UI 预览当作模型已看过。
- 发现首选 Agent 不可用时自动换用其他模型。

## 目标架构

```text
VidBricks 内置界面 ─┐
                    ├─ Agent Runtime Adapter
外部 Agent 终端 ────┘
                         ├─ 同一项目工作区视图
                         ├─ 同一 Skill 和有效 Prompt
                         ├─ 同一 VidBricks 工具注册表
                         ├─ 同一权限和审批策略
                         ├─ 同一代码视频运行时
                         └─ 同一会话或同一项目上下文
```

VidBricks 界面负责输入、选区、附件、进度、预览、审批和候选应用。Agent Runtime 负责模型会话、工具选择、源码创作、观察和修订。

兼容传输可以继续存在，但它必须实现同一套 Runtime Adapter 契约。不能通过一套能力更窄的 `taskChannel` 形成第二种创作语义。

## 主机发现与可迁移性

### 发现流程

主机启动时使用 `src/agent-catalog.mjs` 发现可用客户端。发现过程只读取本机安装信息，不启动模型，不读取凭据，不修改客户端配置。

每个候选 Agent 需要报告以下信息。

```text
agentId
protocol
identity
version
launch path
project cwd
MCP support
image input
audio input
session resume
model selection
reasoning selection
permission requests
code-video runtime
```

项目只保存逻辑 Agent ID、能力要求和用户偏好，不保存主机专属路径、账号、凭据或原生客户端私有会话文件。

### 能力握手

任务开始前，VidBricks 与选定 Agent 进行能力握手。握手结果必须生成能力档位和能力指纹。

能力不足时，界面显示缺失项，Agent 自主判断是否有等效实现。无法满足用户要求时明确说明受限之处，不静默降低目标，也不要求用户选择创作模式。

### 会话迁移

项目迁移和原生会话迁移分开处理。

项目需要保存源码、工程清单、素材索引、音频轨道、检查规则、依赖锁和渲染器版本。原生会话 ID、凭据、客户端私有历史和隐藏上下文留在原生客户端。

迁移到新主机后，VidBricks 重新发现 Agent，并基于项目文件和结构化上下文继续工作。不能假设原生会话 ID 在不同主机上仍然有效。

工程可选地保存 `vidbricks-agent.json` 作为可迁移的 Agent APP / Terminal launcher。该文件只描述 `acp`、`claude`、`codex`、`pi` 或 `terminal` 模式、PATH 命令或工程内相对入口和参数。新主机先按本机 PATH 和工程文件解析它，解析失败时继续提供本机扫描到的其他客户端和手工交接。绝对路径、凭据、登录状态和客户端私有历史不能进入项目文件。

## 工作区与资源视图

### 三层边界

每个任务必须明确返回以下三个边界。

```text
projectRoot
taskScratchpad
agentCwd
```

项目工作区中的文件应通过受控的项目相对路径视图提供给内置和外部 Agent。建议提供以下能力。

```text
project_list
project_read
project_search
project_copy_to_work
project_assets
```

建议默认可读范围包括：

```text
scene.json
drawings/
已批准的 src/ 绘制模块
已批准的 work/ 生成源码
已登记的 public/ 素材
fonts/
依赖锁和渲染配置
```

项目外路径、凭据、用户家目录和未授权工程保持不可见。

### 挂载清单

每个回合需要生成只读挂载清单。

```json
{
  "root": "项目相对根",
  "files": [
    {"path": "drawings/art.tsx", "hash": "...", "read": true},
    {"path": "work/animation.ts", "hash": "...", "read": true}
  ],
  "assets": [
    {"path": "public/product.svg", "hash": "...", "read": true}
  ]
}
```

外置和内置入口的挂载清单必须相同。文件变化后，原有挂载清单失效，Agent 需要重新读取。

## TurnContext 与选区传递

用户选中图层、组件或镜头后，必须发送结构化上下文，不能只发送对象名称。

```json
{
  "schema": "vidbricks.turn-context.v1",
  "projectId": "project-a",
  "composition": "LayeredScene",
  "revision": "当前版本",
  "frame": 48,
  "scope": {"kind": "selection", "ids": ["title", "card"]},
  "selectedLayers": [
    {
      "id": "title",
      "component": "Title",
      "parentId": null,
      "from": 0,
      "to": 90,
      "locked": false
    }
  ],
  "mentions": [],
  "references": [],
  "attachments": [],
  "permissionProfile": "controlled-authoring"
}
```

组件选区还需要提供组件声明、props、content、源码入口、静态依赖、素材引用、父级关系、当前关键帧和当前画面。

Agent 可自主决定查看素材、组件源码与周围画面的顺序。写入选区前核对本轮有效的结构化选区和版本，已随任务提供且仍有效时无需重复调用。缺失或过期时用 `studio_selection` 或等价工具重新读取，不能覆盖新修改。

多个窗口同时打开时，必须携带明确的项目 ID、窗口 ID 和合成 ID。不能使用前台窗口或名称猜测目标。

## Skill、模型与 Prompt

### Skill 主副本

创作 Skill 只能有一个权威主副本。客户端目录只保留同步副本或链接。每次任务记录 Skill hash。

创作 Skill 和编辑器连接 Skill 可以分层，但必须记录入口加载的完整 Skill 集合和版本。

### 注入层级

优先使用原生 Agent 的 developer instructions 或原生 Skill 机制。客户端不支持时，使用项目内只读 Skill 资源和结构化工具读取。

普通用户 Prompt 中拼接的 Skill 不能被视为等同于 developer instructions，必须在能力指纹中标记注入层级。

### 有效 Prompt

内外入口使用同一个有效 Prompt 生成器。宿主保留用户原话顺序，不根据入口偷偷缩短、改写或增加不同工作流要求。

如果入口没有项目文件工具，Prompt 必须明确告知 Agent。不能声明 Agent 可以使用不存在的文件系统或工程读取能力。

## 工具与运行时

### 工具注册表

工具注册表应由一份规范生成以下入口。

- 原生 Codex MCP
- Claude 或 ACP 连接
- 内置 Agent
- 工程 MCP
- 窗口工具
- CLI

工具的名称、输入 schema、错误语义、版本校验、权限标记和媒体返回类型保持一致。

### 代码视频运行时

内外 Agent 使用同一套已审核的代码视频运行时契约，包括：

- React、TypeScript 和 esbuild 版本
- Canvas 和绘制 API
- 动画和音频工具
- 字体集合
- 渲染器
- 检查脚本
- 依赖锁
- 运行时资源版本
- `codeVideoPipelineFingerprint` 能力握手和漂移拒绝

契约只允许项目资源视图中声明的字体和素材进入渲染。实际二进制工具仍需在主机上通过 VidBricks 的离线准备流程校验。不允许外部 Agent 使用项目没有的渲染后端，然后要求内置 Agent 复现同一效果。缺失依赖必须明确报告，不得静默改写成低保真实现。

### 观察与修订

代码视频创作支持以下循环，具体工具、顺序和修订次数由 Agent 决定。

```text
写入源码
→ 运行
→ 渲染关键帧和音频检查
→ Agent 读取结果
→ 修订
→ 再次验证
```

Agent 可自由选择实现方法、观察时刻和修订路径，无需逐步请求确认。已发起审图且用户改动设计方向时，展示新图片并重新确认。复核时对照[已确认的目标与实际输出](ai-creation-v1.md#实际输出验收)，核查当前版本的全幅画面、必要的变化前后帧和对应混音。结构正确、层数足够或工具执行成功都不能代替结果核对。

## 权限和应用边界

同一能力档位的内外 Agent 使用同一权限配置。

- 项目源码默认只读。
- 任务工作区可写。
- 正式工程通过候选和版本检查应用。
- 外部路径、凭据和网络能力需要显式授权。
- 项目内 MCP 的工具调用权限与设计确认分开。提交 brief 或补齐参数不代表用户看过并确认了图片。应用前检查候选、设计和实际输出版本，保存可恢复版本。
- 版本冲突必须停止应用并要求重新读取。

内外入口默认允许自主制作候选。用户要求先审图或已发起审图时，应在当前对话展示多张不同的设计图，用户明确同意后才能按该设计改稿。确认设计方向不代表采用候选。确认渠道决定了宿主能验证的范围。

- 编辑器接管确认时，只有发起请求的窗口能答复当前图片消息。取消、退回、旧问题 ID 和 Agent 自行调用 `acknowledge` 都无法放行。
- 手动交接与独立 MCP 返回 `awaiting_user` 时，外部客户端负责在原对话中展示图片并取得用户确认。宿主检查 `acknowledge` 携带的 `designRevision` 是否对应当前待确认稿。`relayed` 表示客户端转达了确认，宿主无法独立核实外部对话内容。没有宿主确认通道且未调用 `present` 的旧客户端仍有兼容路径，不能声称所有外部写入均已强制验图。
- 已登记目标的验收记录绑定设计和候选版本。更新设计后重新确认，修改候选或关联素材后重新检查输出。审美和创作方法不由宿主评分或指定。

## 能力指纹

每次任务记录以下信息。

```text
agent ID
protocol
model ID
model version
reasoning effort
system prompt hash
developer prompt hash
skill hash
tool catalog hash
project root identity
project mount manifest hash
task scratchpad identity
runtime version
dependency lock hash
renderer version
font manifest hash
audio pipeline version
canvas settings
random seed
approval profile
```

能力指纹用于解释内外结果差异。它不能替代实际画面和音频检查。

## 验收要求

任何能力对齐改动至少覆盖以下测试。

### 两个正例

使用两个不同题材或工程，确认内外入口都能读取同一份源码、素材、字体和组件，并生成自定义代码视频。

### 一个反例

使用未登记素材、项目外路径或未批准依赖。所有入口都应拒绝，并返回同一类原因。不能静默换素材或降级动画。

### 跨入口

至少比较以下入口。

- 原生客户端
- VidBricks 内置 Agent
- CLI
- 窗口工具
- 工程 MCP

比较项目包括：

- 可见文件清单
- 工具目录和 schema
- 图片和音频返回内容
- 运行时能力
- 依赖和字体
- 工具调用轨迹
- 场景和绘制源码
- 关键帧差异
- 音频测量
- 结构诊断
- 设计稿实际展示、确认来源、退回与过期处理
- 当前候选的目标、观察证据与验收结果

一条样片通过不能证明能力完成。缺少真实模型授权时，使用固定 Agent fixture、模拟数据和离线渲染验证，并明确标记未验证项。

## 当前实现差异

以下文件代表当前需要逐步收敛的边界。

| 文件 | 当前职责 | 对齐要求 |
| --- | --- | --- |
| `src/agent-catalog.mjs` | 发现本机 Agent | 增加能力握手和能力档位 |
| `src/agents.mjs` | 选择并连接 Agent | 统一 Runtime Adapter |
| `src/agent-task.mjs` | 创建内置任务和工具通道 | 使用统一工具注册表和有效 Prompt |
| `src/agent-channel.mjs` | 文件型任务桥接 | 保持 typed tool、image 和 audio 语义 |
| `src/agent-draft.mjs` | 生成上下文和工作稿 | 输出统一 TurnContext 和挂载清单 |
| `src/agent-workspace-view.mjs` | 受控项目资源视图 | 统一 projectRoot、taskScratchpad、agentCwd 和资源挂载 |
| `src/agent-tool-registry.mjs` | 工具 descriptor 注册表 | 统一名称、描述、schema、权限和入口范围 |
| `src/live-production.mjs` | 代码视频工具 canonical descriptor | 为 `video_*` 提供跨入口共享的描述和 schema |
| `src/code-video-pipeline.mjs` | 代码视频运行时契约 | 统一依赖、字体、渲染器、编码器、音频和指纹 |
| `scripts/render/renderer-contract.mjs` | 渲染工具身份 | 统一浏览器、截图、编码和混音入口的版本描述 |
| `src/turn-context.mjs` | TurnContext 规范化与断言 | 统一项目、选区、引用、附件和权限字段 |
| `src/agent-profile.mjs` | 有效 Prompt、Skill、工具和工作区指纹 | 记录内外入口使用的有效上下文和注入层级 |
| `src/agent-capabilities.mjs` | Agent 能力档案、指纹和要求校验 | 握手确认实际能力，缺失能力时在发送前拒绝 |
| `src/agent-project.mjs` | source-only 项目任务和暂存 | 复用统一 source-only 工具 descriptor，保留比较写入保护 |
| `src/agent-codex.mjs` | 连接 Codex app-server | 对齐 cwd、Skill、MCP、模型和审批 |
| `src/agent-sessions.mjs` | 保存会话指针和锁 | 区分项目迁移和主机会话 |
| `src/studio-tools.mjs` | 生成窗口和任务工具 | 与工程 MCP 使用同一注册表 |
| `src/mcp.mjs` | 工程和窗口 MCP | 暴露统一项目文件视图 |
| `src/author-workspace.mjs` | 任务 scratchpad 和隔离运行 | 显式区分项目工作区和任务工作区 |
| `src/author-js.mjs` | 隔离 JS、TS 执行 | 使用共享的受控代码视频运行时 |
| `runtime/agent-turn.mjs` | 编辑器回合上下文 | 传递统一 TurnContext 和选区版本 |
| `runtime/src/editor/agent-controls.mjs` | Agent 选择、连接和交互 | 显示能力档位、缺失能力和审批状态 |

当前实现中出现以下任一差异时，不能把结果解释为单纯模型随机性。

- 原生 Agent 以项目根目录运行，内置 Agent 只看到任务快照。
- 一个入口有项目文件搜索，另一个入口只有 `scene.json`。
- 一个入口收到 image data，另一个入口只收到文件路径。
- 一个入口加载原生 developer instructions，另一个入口只收到普通 Prompt。
- 一个入口能使用依赖或字体，另一个入口看不到它们。
- 一个入口拥有多轮修订，另一个入口只执行一轮。

## 改造顺序

### P0

1. 建立统一 Agent Runtime Adapter 和能力握手。
2. 统一项目根目录、任务 scratchpad 和 Agent cwd 的可见性契约。
3. 为内外入口提供同一项目文件、源码、素材和字体视图。
4. 统一工具注册表、typed tool、图片和音频传输。
5. 建立统一 TurnContext，支持图层、组件、镜头、时间范围、附件和版本。
6. 禁止能力不足时静默换素材、换模型或降级创作。

### P1

1. 统一 Skill 主副本、注入层级和 hash 记录。已完成 Skill manifest、主文档 hash、bundle hash 和任务通道复核，`VIDBRICKS_SKILL_ROOT` 可指向主机共享副本。
2. 统一代码视频运行时、依赖、字体、渲染器和音频管线。已完成共享契约、工具二进制身份强校验、运行时源码输入摘要和主要入口接入。
3. 支持观察、渲染、读取和修订的多轮闭环。已提供有界 `turnLoop` 和 `body.turns`，复用同一任务通道与原生会话，其他协议的默认策略仍待统一。
4. 支持主机发现、能力档位和明确的能力缺失提示。
5. 保留项目可迁移信息，隔离主机专属会话和凭据。

### P2

1. 建立能力指纹和差异诊断。
2. 增加双题材、反例和跨入口 parity 回归。
3. 在 UI 中显示当前 Agent、模型、能力档位、可见文件和运行时版本。
4. 清理文档、注释、测试和实现之间的契约漂移。

## 变更控制

后续任何 Agent、Skill、MCP、工作区、运行时、渲染器或素材挂载优化，都必须回答以下问题。

1. 内置和外部入口是否仍使用同一有效上下文。
2. 同一能力档位的读写和运行权限是否仍然一致。
3. 用户选区、组件源码、附件和版本是否仍以 TurnContext 传递。
4. 另一台主机能否重新发现可用 Agent 并继续项目创作。
5. 是否补充了两个正例、一个反例和至少一个跨入口回归。
6. 是否记录了新的能力指纹字段。
7. 在相同授权下，Agent 能否沿用原生工具，从空白工程自主完成整片。实际发送的 Skill、工具调用结果和返回媒体能否支持这一判断。
8. 用户脱离模型手动换图、改字或调时后，Agent 能否在正确版本上续改，保留无关内容。重开工程和导出时结果是否一致。

任何只提升单一 Agent、单一客户端、单一题材或单一素材效果的特判，不能作为协议实现。需要真实模型测试时，必须取得当次明确授权，并记录模型、次数和费用范围。

