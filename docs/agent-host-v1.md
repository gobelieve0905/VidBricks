# VidBricks Agent Host 架构设计

版本：v1

状态：设计与最小闭环实现

## 目标

VidBricks 内部 Agent 应该拥有外部 Agent 在同一个工程工作区中实际拥有的能力。内部面板与外部终端可以是不同界面，但不能使用两套被裁剪过的工作区、工具目录、App Bridge 或版本语义。

本方案把 Agent 视为运行在工程工作区中的完整 Runtime。VidBricks App 负责工作区、选区、批注、版本快照、渲染、检查、审批和恢复。Agent Runtime 负责理解需求、调用工具、修改文件、运行代码、观察结果和继续修订。

## 不可偏离的核心定位

1. Agent 应能像在原生客户端中一样使用已授权的工具，从零制作整片或接手续改。编辑器邀请任务提交候选，正式工程的写入遵守所属入口的授权和版本检查。
2. 写入正式工程前，App 必须保护当前版本。生成候选不代表用户已采用，也不能迫使用户先保存未完成的手调。
3. Agent 的修改形成新的工程版本，用户决定是否把该版本设为当前版本。
4. 用户可以选择图层、组、组件、实例、关键帧、动画轨道、音轨、音频片段、源码文件、镜头、时间范围和画面批注，并把结构化选择传给 Agent。
5. 内部 Agent 使用与外部 Agent 相同的 Runtime、工作目录、文件能力、终端能力、Skill、模型配置、审批策略和 VidBricks App Bridge。
6. 工作区能力来自 Agent Host，不来自某个客户端适配器的临时工具目录。
7. MCP、CLI、插件、窗口和内部面板只是连接 Agent Host 的传输或界面方式。

## 术语

### Agent Host

由 VidBricks App 管理的本地运行环境。它为 Agent Runtime 设置真实工作目录，挂载统一 App Bridge，记录能力指纹，保存版本快照，并把内部与外部入口连接到同一个工作区。

### Workspace

当前 VidBricks 工程的真实根目录。Agent 在该目录中读取源码、素材、字体、依赖、配置和工程文件，也可以在权限范围内写入这些文件。

`.git/`、任意层级的 `node_modules/`、`.vidbricks/agent-host/` 和 `.vidbricks/agent-turns/` 属于版本控制、运行时依赖或 Host 内部元数据，不作为 Agent 工程载荷快照。`node_modules/` 仍留在真实工作区供 Runtime 使用。其他工作区文件进入同一份清单和能力范围。工程载荷中的符号链接仍会被拒绝，避免工作区读写和版本恢复沿链接访问工作区外内容。

### App Bridge

面向 VidBricks 工程状态的统一 API。它提供选区、批注、图层、时间线、素材、渲染、音频、检查和版本操作。内部与外部入口使用同一套 schema 和返回语义。

### Project Version

工程的一次完整快照。Agent 写入前保存旧版本，Agent 写入后的工作区登记为新版本。当前版本指针由用户决定是否移动。

### Capability Smoke Test

在实际 Agent Runtime 启动任务前执行的离线能力检查。它会验证工作区读写、内部与外部入口共享文件、App Bridge、版本快照和恢复能力。

## 责任边界

### VidBricks App

- 持有工程根目录、版本索引和恢复权。
- 提供选区、批注、当前帧、时间范围和工程状态。
- 启动并管理 Agent Host。
- 为工作区写入建立版本快照。
- 监听文件变化并登记 Agent 版本。
- 提供渲染、音频、结构和可编辑性检查。
- 在外部路径、网络、依赖安装、删除和导出前请求审批。
- 展示版本差异，并让用户选择应用、继续修改或恢复旧版本。

### Agent Runtime

- 使用完整工作区文件和终端能力。
- 使用与外部 Agent 相同的模型、Skill、工具和会话能力。
- 读取用户的结构化选区与批注。
- 自主决定创作、观察、修订和代码组织方式。
- 通过 App Bridge 获取 VidBricks 专属状态和检查结果。

### Transport Adapter

Transport Adapter 只负责启动、认证、流式输出、取消、重连和消息传输。它不能重新定义工具、工作区、版本或创作状态。

## 启动契约

每个 Agent 回合使用同一份 RunSpec。规范文件位于 [`docs/schemas/agent-run.v1.schema.json`](schemas/agent-run.v1.schema.json)，Host 在创建 Runtime 时执行必需字段校验。

```json
{
  "schema": "vidbricks.agent-run.v1",
  "runId": "run-id",
  "sessionId": "session-id",
  "surface": "internal",
  "workspaceRoot": "/absolute/project",
  "cwd": "/absolute/project",
  "hostCwd": "/absolute/project",
  "baseVersion": "version-id",
  "selection": {},
  "appBridge": {
    "schema": "vidbricks.app-bridge.v1",
    "transport": "loopback-bearer",
    "endpoint": "local-endpoint",
    "token": "per-run-token",
    "sessionId": "session-id",
    "runId": "run-id",
    "methods": ["selection.get"]
  },
  "runtime": {
    "id": "selected-agent",
    "version": "runtime-version"
  },
  "skill": {
    "hash": "skill-hash",
    "bundleHash": "skill-bundle-hash"
  },
  "environment": {
    "path": "sanitized-path",
    "cwd": "/absolute/project",
    "hostCwd": "/absolute/project",
    "inheritedKeys": ["PATH"],
    "injectedKeys": ["VIDBRICKS_AGENT_HOST_RUN_SPEC"],
    "secretValuesOmitted": true
  },
  "permissions": {
    "workspaceRead": true,
    "workspaceWrite": true,
    "shell": true,
    "codeExecution": true,
    "network": true
  },
  "model": null,
  "thinking": null,
  "capabilityFingerprint": "run-capability-fingerprint"
}
```

受限桌面沙箱禁止本机监听时，Host 会把 `transport` 切换为 `file-bearer`，在工程 `.vidbricks/agent-turns/` 或用户状态目录创建权限为 700 的临时桥接目录。此时客户端应使用 VidBricks 提供的桥接客户端读取 `VIDBRICKS_AGENT_HOST_BRIDGE_TRANSPORT` 和 `VIDBRICKS_AGENT_HOST_BRIDGE_DIRECTORY`，不要直接对空的 `VIDBRICKS_AGENT_HOST_BRIDGE_URL` 调用 `fetch`。桥接目录只保留当前回合，关闭或取消时删除。工作区读写和任务工具仍可继续，网络能力按客户端实际权限协商，不能从 Host 的桥接状态推断网络已开启。

内部面板和外部终端必须使用相同的 RunSpec。只有展示方式、消息传输和审批 UI 可以不同。

当前 P1 接线方式如下。Transport 描述遵守 [`docs/schemas/agent-transport.v1.schema.json`](schemas/agent-transport.v1.schema.json)。

- 内部面板通过 `withAgentTools` 创建一个 Host，原生协议适配器使用 Host 的 `runtime.spawn` 启动客户端。子进程的 cwd、PATH、RunSpec 环境变量和 App Bridge 都由 Host 注入。
- 外部终端交接把同一份 RunSpec 放在交互请求的 `target.runSpec` 元数据中。凭据不会拼进用户可复制的 Prompt，外部 Transport Adapter 负责把它交给目标 Runtime。
- Agent APP / Terminal 可以使用工程根目录的 `vidbricks-agent.json` 配置 portable launcher。它可以描述 `acp`、`claude`、`codex`、`pi` 或未知进程的 `terminal` 模式，以及 PATH 命令或工程内相对入口和参数。Host 在当前主机解析入口后，通过同一 `runtime.spawn`、RunSpec 环境和 App Bridge 启动外部 Runtime。解析不到时保留手工交接，并显示缺少本机程序。
- `terminal` 模式不解析 stdout，也不宣称未知 Agent 具备原生模型或会话能力。Host 额外提供 `VIDBRICKS_AGENT_HOST_REQUEST_FILE`、`VIDBRICKS_AGENT_HOST_TASK_DIR` 和 `VIDBRICKS_AGENT_HOST_RESULT_FILE`。未知进程写入 `vidbricks.agent-runtime-result.v1` 后，Host 自动返回结果并保留工作区版本。未写入有效结果时，回退到人工交接。
- 没有工程 launcher 时，Host 继续扫描当前主机已安装的客户端。开源工程不依赖提交者的绝对路径或用户凭据，其他主机安装客户端后可直接使用发现结果。
- 旧 `taskChannel` 仍保留兼容路径，暂时不是统一 Host 的最终主路径。它不会替代 Host 的工作区、版本或 App Bridge 契约。

P1 的 `network` 权限报告为继承本机 Agent 的实际策略。当前 Host 没有声明网络隔离，不能把它报告为已禁用。

## 能力指纹

能力指纹记录实际可用能力，而不是客户端自报的能力。

```text
runtime id and version
workspace root
workspace read and write
shell and code execution
App Bridge schema
Skill bundle
model profile
permission profile
image and audio input
version snapshot and restore
```

如果内部与外部入口的必需字段不同，App 不能显示“能力等同”。它必须显示缺失项，或拒绝以等同模式启动。

## 选区和批注

选区是创作上下文，不是把 Agent 限制成局部工具的理由。

```json
{
  "projectId": "project-id",
  "compositionId": "main",
  "version": "version-id",
  "frame": 48,
  "range": {"from": 30, "to": 90},
  "targets": [
    {"kind": "layer", "id": "scene:title"},
    {"kind": "keyframe", "id": "scene:title.opacity.48"},
    {"kind": "audioTrack", "id": "music-main"}
  ],
  "annotations": [
    {"target": "scene:title", "text": "落下时更轻一点，保留文字内容"}
  ]
}
```

Agent 可以读取授权范围内的上下文，检查相邻镜头、共享组件和音画联动。用户限定修改范围时，读取权限不扩大写入范围。需要改动范围外的对象时，先列明影响和原因，取得相应授权后再修改。

## 版本流程

```text
保存 version-N
    ↓
Agent 在正式工作区中读写
    ↓
登记 version-N+1
    ↓
用户预览和比较
    ├── 设为当前版本
    ├── 继续让 Agent 修改
    └── 恢复 version-N
```

版本快照必须包含 Agent 修改所涉及的完整工程载荷文件、文件 hash、父版本、运行时、会话、选区和检查结果。`node_modules/` 等协议排除目录由 Runtime 直接使用，不进入载荷清单和版本恢复。版本恢复不能删除或覆盖 Agent Host 自己的索引和锁文件。

## App Bridge 最小能力

```text
workspace.describe
selection.get
selection.get_annotations
project.get_state
layers.inspect
timeline.inspect
assets.search
assets.inspect
render.frame
render.audio
render.compare
check.structure
check.editability
version.current
version.create
version.diff
version.restore
version.set_current
```

标准文件、终端和代码工具由 Agent Runtime 提供。App Bridge 只承载 VidBricks 工程状态和媒体能力。

## 状态边界

```text
host-open
  → base-snapshotted
  → agent-working
  → version-recorded
  → user-reviewing
  → applied | restored | retained
```

以下情况必须停止写入并报告：工作区路径变化、版本冲突、Host 断开、受保护对象变化、版本快照损坏或恢复失败。

## 最小闭环

当前实现先覆盖以下闭环：

```text
创建 Host
→ 保存基础版本
→ 内部入口写入工作区
→ 外部入口读取同一文件
→ 外部入口继续写入
→ 内部入口读取同一文件
→ 两个入口调用同一个 App Bridge
→ 保存 Agent 新版本
→ 恢复基础版本
→ 确认修改被撤销且原文件保持不变
```

这个闭环使用离线固定数据，不启动真实模型，不调用第三方客户端，也不把测试文件写入用户正式工程。

## Todo

### P0 规范与核心 Host

- [x] 建立 Agent Host 架构文档。
- [x] 定义共享工作区、App Bridge、版本快照和能力 smoke test 的最小契约。
- [x] 实现单一 Host 对象和内部、外部两个共享入口。
- [x] 实现工作区全量文件清单、读取和写入。
- [x] 实现工作区路径越界和符号链接保护。
- [x] 实现基础版本和 Agent 新版本快照。
- [x] 实现版本恢复，并保护 Host 内部索引。
- [x] 实现 App Bridge 的最小默认方法和可注入处理器。
- [x] 实现内部、外部入口共享工作区的 smoke test。
- [x] 实现能力指纹和 smoke test 结果。
- [ ] 为版本快照加入跨进程写锁和崩溃恢复日志。
- [ ] 为快照加入大文件、硬链接和权限位处理策略。

### P1 Agent Runtime 接入

- [x] 定义统一 RunSpec JSON Schema，并在 Host 创建 Runtime 时校验。
- [x] 让内部面板直接启动完整 Agent Runtime。
- [x] 让外部终端通过同一个 Agent Host 接收 RunSpec 和 App Bridge 会话。
- [x] 实现外部 Transport Adapter，按 RunSpec 注入工作区 cwd、环境和 App Bridge。
- [x] 接入工程内可迁移 launcher 配置，按当前主机解析并自动启动外部完整 Runtime。
- [x] 将 Skill、模型、环境变量、PATH 和权限纳入 RunSpec。敏感环境变量值不写入 RunSpec。
- [x] 实现 App Bridge 的本地 loopback 安全传输和每次 Runtime 的短期 bearer 凭据。
- [x] 将终端、文件和代码执行能力接入 Host 的能力 smoke test。
- [x] 为内部和外部入口生成同一份 Host 能力报告和 RunSpec 指纹。
- [ ] 禁止内部入口继续使用独立的缩减版 task channel 作为主路径。

### P1 工程状态和版本

- [x] 将 Agent 回合的基础版本和候选版本接入 Version Store，并保留用户应用决定。
- [ ] 记录完整 changed files、changed layers、changed ranges 和 evidence。
- [ ] 实现 Agent 工作期间的文件监听。
- [ ] 实现用户手调与 Agent 修改的冲突诊断。
- [ ] 实现版本差异中的源码、图层、关键帧、音轨和资源视图。
- [ ] 实现用户应用、继续修改、保留分支和恢复旧版本。
- [ ] 将渲染器和音频管线指纹写入 Agent 版本记录。

### P1 选区、批注和多模态上下文

- [ ] 统一图层、组、组件、实例、关键帧、音轨、镜头和源码的 Selection Manifest。
- [ ] 统一画布批注、时间范围批注、音频批注和图片附件。
- [x] 让 Agent 读取选区，同时保留整个工作区访问能力。
- [ ] 在版本差异中标出选区外修改。
- [ ] 将当前帧、独显图层、音频波形和源码片段接入 App Bridge。

### P2 渲染、检查和证据

- [ ] 统一关键帧、时间范围、独显图层和混音的渲染接口。
- [ ] 统一结构、源码、可编辑性、资源和音频检查接口。
- [ ] 记录每次渲染和检查的输入版本、输出 hash 和诊断。
- [ ] 让内部和外部入口读取同一种图片、音频和检查证据。
- [ ] 应用版本前强制完成必要的工程检查。
- [ ] 将审美建议与技术硬门禁分开。

### P2 传输和客户端

- [ ] 以同一 schema 生成内部、MCP、CLI、窗口和插件入口。
- [ ] MCP、CLI 和窗口只作为 Transport Adapter。
- [ ] 移除各入口手工维护的工具目录和状态机。
- [ ] 实现连接恢复、取消、审批和事件流。
- [ ] 实现 macOS 和 Windows 的相同工作区启动与路径验证。
- [ ] 外部连接断开时保留 Agent 版本，不丢失工作区修改。

### P3 质量和迁移

- [ ] 用两个不同工程验证内部、外部共享工作区和 App Bridge。
- [ ] 用一个过期版本、越界路径或非法资源作为反例。
- [ ] 对比内部和外部的能力指纹、文件清单、Bridge 结果和版本恢复结果。
- [ ] 用固定 Agent Runtime fixture 验证完整读写、渲染和恢复流程。
- [ ] 真实客户端测试前取得当次授权并记录模型、次数和费用范围。
- [ ] 将旧 Agent 适配器降为兼容层。
- [ ] 新 Host 通过完整回归后移除旧的 Agent 业务状态机。
- [ ] 更新 `docs/native-agents.md`、`docs/agent-parity-v1.md` 和 `CHATGPT.md`。

## 迁移原则

先建立新的 Host、协议和测试，不直接删除现有 Agent 连接代码。现有渲染、工程、资源和验证模块可以复用。新的 Host 通过两正例、一个反例和内部/外部共享闭环后，再逐步替换旧入口。

