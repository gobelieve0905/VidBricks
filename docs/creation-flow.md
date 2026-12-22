# VidBricks 创作、连接与恢复

本页说明工程和会话的状态边界。作者可以随时编程、观察、分析素材、修改工作稿和重新试验，无需按固定顺序调用工具。

## 入口与职责

| 模块 | 职责 | 不能替用户做的决定 |
| --- | --- | --- |
| `src/agent-catalog.mjs` | 根据用户环境、安装路径与显式注册信息列出候选。用具体安装标识检查路径是否变化 | 不按厂商排优先级，不在列举时启动程序或尝试登录 |
| `src/agents.mjs`、`agent-catalog.mjs`、`agent-connection.mjs`、`agent-transport.mjs`、协议适配器 | 启动选定客户端或按工程 `vidbricks-agent.json` 解析 Agent APP / Terminal launcher。未知 `terminal` 进程不走 JSON 协议，只继承 RunSpec、工作区、Bridge 和请求文件 | 不切换客户端和供应商，不注入创作系统提示，不代答审批 |
| `src/agent-sessions.mjs` | 按工程、合成和本地对话保存原生会话指针，防止同一原生会话被并发派发 | 不读取私有会话数据库，不复制或重放原生历史 |
| `src/agent-task.mjs`、`agent-channel.mjs` | 传递原始要求、选区、画布和临时工具调用信息 | 不自动调用第二个模型来复核，也不替客户端选择观察帧 |
| `src/agent-draft.mjs`、`app-hub.mjs`、`live-production.mjs` | 在同一份工作稿上解析实例、图层、源码、声音与候选版本 | 不强制分镜数量、固定选帧、固定创作步骤或固定重试次数 |
| `src/native-tools.mjs`、`author-workspace.mjs`、`agent-observe.mjs` | 在工程、窗口、原生会话中共享脚本、场景、检查与渲染语义 | 不把脚本隔离区当作用户终端的权限设置 |
| `runtime/agent-turn.mjs`、`assistant-history.mjs` | 保存本地预览与检查点，验证范围、草稿及素材是否仍然匹配 | 不把生成完成等同于用户已接受，不把抽检结果等同于整片质量 |

## 通用修改与回归边界

- 所有项目修改先抽象可复用的能力，再处理当前样片。禁止为单一素材、题材、玩法、对象 ID、帧号、客户端或失败工程增加专用分支。
- 玩法验证使用通用的对象、事件、状态、轨迹和结果接口。题材只提供数据和语义，不能为某一个游戏写宿主专用状态机。模型的说明或 evidence 不能替代实际验证。
- 新增能力必须同时覆盖不同题材或工程的正例、反例和至少一个跨入口用例。单个样片、固定名称或固定时间点通过时，仍需继续验证通用边界。
- 发现个例失败时，修复抽象层并补回归测试。不能把失败隐藏在调用方、提示词、资源索引或测试夹具的特判中。

## 任务中断时

- 先区分原生客户端正在执行、等待用户确认、渲染尚未完成、等待取回、协议断开和已结束。只有原生客户端确认的模型和会话信息才可作为事实展示。
- 编辑器轮询重连从同一任务继续，不补发已经提交的请求。停止时只中断当前请求及其启动的子进程。原有终端和 APP 由用户自己管理。
- 相同画面多次返回时可以展示提示。它既可能是无效观察，也可能是作者刻意复核。不要因此自动改写指令、继续调用模型、改选帧或强制退出。
- 当前窗口、工程文件、素材或绘制源发生变化后不得覆盖无关改动。可以安全重算的独立修改需展示新的预览，冲突由用户决定。
- 原始客户端不可用时保留本地记录，向用户说明重新连接或使用原会话交接的方法。接入原有终端或 APP 的具体边界见[使用说明](native-agents.md)。

## 开发与复验

- `node --test test/native-agents.test.mjs test/integration.test.mjs test/app-hub.test.mjs` 验证连接选择、续接、同名安装、跨窗口授权、点选、整片及批量修改。
- `node runtime/test/verify-native-agents.mjs` 验证用户从编辑器点选、追改、应用、审批和交接。
- `node runtime/test/verify-studio-agent.mjs` 与 `node runtime/test/verify-agent-media.mjs` 使用固定客户端，直接走本轮工具命令，分别检查多文件绘制和参考视频取帧。
- `node runtime/test/verify-native-agents.mjs` 使用本地协议替身检查点选、追改、审批、原会话交接和效果提取。macOS 与 Windows 打包验收还会从应用资源目录装载同一套模块。独立窗口的两轮绘制、同帧比较与撤销由 `node runtime/test/verify-window-precision.mjs` 检查。
- `npm run test:freedom` 验证制作、观察、技术检查、预览、保存和导出。可用 `VIDBRICKS_TEST_CONCURRENCY` 指定离线测试文件并发数。它不影响实际客户端任务。
- 真实客户端创作效果需另行取得当次授权。离线测试仅验证功能与渲染结果，不能据此判断模型的创作质量。
