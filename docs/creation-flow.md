# VidBricks 生成与恢复

本页覆盖编辑器的制作流程和共享 Pi 工具。一次用户提交可以包含多次推理、工具执行、渲染和复核。同一流程适用于普通视频和广告。用户明确要求制作、分析或修改休闲游戏广告时才启用专用创意指导。

## P0 至 P8 的实现与检查

| 阶段 | 处理方式 | 核对位置 |
| --- | --- | --- |
| P0 限制审计 | 分开核对模型调用、工具传输、场景容量、隔离和成片验收。累计用量用于观察 | 本页、docs/context-budget.md |
| P1 消除任务配额 | 移除输入长度、累计查询字节、工具调用次数和固定修复轮数对制作任务的阻断。长材料按页取回 | src/creation-query.mjs、runtime/assistant-request.mjs |
| P2 隔离制作 | 仅操作工程副本。计算表达式以 AST 解读，在独立 Worker 中运行，计算器没有系统命令、动态导入、网络或任意文件读写能力 | src/scene-compute.mjs、src/project-workspace.mjs |
| P3 读取和修改 | video_task 获取任务、素材、参考图和图层目录。video_context 读取当前草稿、实例和帧区间。video_append 追加，video_patch 局改，video_compute 计算批量数据 | src/studio-generation-tools.mjs、src/scene-patch.mjs |
| P4 修复与恢复 | 预检与宿主共用输入规范化和诊断。按阶段、问题与版本识别停滞。已写工作稿、检查通过的预览、原始版本分别保存 | src/creation-loop.mjs、runtime/creation-draft.mjs、runtime/creation-stages.mjs |
| P5 上下文 | 按任务选协议，重用参考分析和检索结果，省略重复抽帧。长轨道仅在可补读时推迟发送。必需素材、用户要求、禁止项和精修锁保留 | runtime/creation-context.mjs、runtime/creation-knowledge.mjs、src/generation-tools.mjs |
| P6 原生会话 | 在同一 Pi 请求进程中处理压缩与截断续做。完整制作的修复沿用对应工程、合成与会话分支。局改和独立复核保留各自范围 | src/pi.mjs、runtime/assistant.mjs、runtime/pi-history.mjs |
| P7 验收 | 对广告逐项核对玩法、画面、运动、创意证据和真实混音。默认 BGM、动作音效及卡点按用户指定分别关闭。长配乐重音按绝对帧分段，原创多声部逐轨渲染 | runtime/video-sound.mjs、runtime/agent-sound.mjs、runtime/creative-quality.mjs |
| P8 回归 | 覆盖跨题材、密集事件、长序列、超过旧轮数的修复、无效循环、会话隔离、断点恢复及原生扩展接入 | runtime/test/creation-flow.test.mjs、runtime/test/creation-stages.test.mjs、runtime/test/verify-creation-tools.mjs |

## 判断一次任务为什么停止

- 工具检查给出相同问题且版本没有变化时，已写稿交宿主编译。若相同问题和稿件再次出现，保留现场并报告。用户取消、网络中断、模型不可用和复核失败分别处理。
- 供应商仍有实际上下文窗口和单次输出容量。压缩后按需读取 video_task 的 instruction、assets、layers 与编号图片。输出截断时保留落盘进度并尝试分批继续。没有有效进展时保留诊断。
- 工程容量、Worker 隔离、输入格式、解码内存、渲染资源和文件访问边界仍生效。超出时需定位具体对象或拆分等价数据。禁止静默截掉内容、减少画面或音轨以通过。
- 保存检查点不代表验收通过。恢复前核对工程、原始要求、依赖及候选摘要。旧版本只能在隔离副本中重新验收。复用素材需通过对照和质量检查，无法匹配时保留原创。
- 观察每次提交的实际输入与缓存用量、模型回合、工具调用、变更版本、失败阶段、恢复结果和质量证据。比较同一组样本的首次提交验收率和覆盖率，分别记录外部失败、主动取消和未验证项。离线结果不能推算线上成功率或成本。

## 离线复验

```sh
node --test runtime/test/creation-flow.test.mjs runtime/test/creation-stages.test.mjs runtime/test/creative-quality.test.mjs test/generation.test.mjs
node runtime/test/verify-creation-tools.mjs "$(command -v pi)"
node runtime/test/verify-stage-recovery.mjs
node runtime/test/verify-native-chat.mjs
node runtime/test/verify-ai-sessions.mjs
node runtime/test/verify-assistant-panel.mjs
node scripts/desktop-parity-smoke.mjs
node runtime/rights.mjs
```

原生扩展测试使用临时用户目录和仅监听回环地址的固定应答服务。测试不应使用用户工程或真实模型密钥。
