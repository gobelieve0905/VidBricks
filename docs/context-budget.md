# AI 消耗基线与开发定位

| 修改目标 | 先看入口 | 最小回归 |
| --- | --- | --- |
| 工程、窗口图层查询与预览 | src/layer-api.mjs 的 layerRequest、describeLayers | test/context-budget.test.mjs、test/app-hub.test.mjs |
| 工具参数和协议 | src/mcp.mjs、src/studio-extension.mjs、STUDIO-EDITING-V1.md | test/mcp.test.mjs、test/client-plugins.test.mjs |
| 整片与局改 | runtime/creation-context.mjs 的 creationPrompt、runtime/studio-agent.mjs 的 generate | runtime/test/creation-context.test.mjs、creation-workspace.test.mjs |
| 精修、咨询、版本变体 | runtime/edit-context.mjs 的 exactMove、compactEditContext、editInstructions，runtime/assistant-request.mjs 的 ask、runtime/assistant.mjs 的 refineLayers 和 finishRefinement | runtime/test/creation-cost.test.mjs、guard.test.mjs |
| 模型选择、任务重连、预览 | runtime/src/editor 下的 assistant-service.mjs、assistant.mjs 的 reconnect、assistant-review.mjs | runtime/test/verify-assistant-flow.mjs、verify-assistant-panel.mjs |
| 会话与历史版本 | runtime/assistant-history.mjs | runtime/test/verify-ai-sessions.mjs |
| 生成选区、素材绑定 | runtime/creation-scope.mjs 的 inputs 和 prepareScope | runtime/test/agent-bindings.test.mjs |
| 分镜 | runtime/creation.mjs 的 guide、planLibrary | runtime/test/story.test.mjs |
| 素材整理和视频抽帧 | runtime/asset-analysis.mjs、runtime/src/editor/video-samples.mjs、runtime/media-library.mjs 的 videoVersion | runtime/test/creation-context.test.mjs、verify-agent-media.mjs |
| 模型计量 | src/model-usage.mjs 的 modelUsage | runtime/test/creation-cost.test.mjs |

## 离线复测

在仓库根目录运行。工程目录指向本地副本来源，默认目标为 wreath:se，第 12 帧。脚本只复制两份工程 JSON 和 public 的普通目录与文件，在临时目录读写。需要足够的临时磁盘空间。无需安装工程依赖，无真实模型回退。

```sh
node runtime/test/benchmark-context.mjs "$PROJECT" wreath:se 12
node --test test/context-budget.test.mjs test/app-hub.test.mjs runtime/test/creation-cost.test.mjs
node runtime/test/benchmark-creation.mjs
```

首轮按 1080×1920、30 fps、1770 帧，1505 个对象、1503 个返回行和 618 个媒体条目测量。两份 JSON 拼接后的 SHA-256 为 `1aa7604dac3c87b045f1339f91b8e8d75673b3129da82f2240f5372b77d99795`。比较时另核对素材清单，摘要不含媒体内容。测试数据留在本机。

| 第 12 帧，UTF-8 字节 | 1e4648e | 首轮优化 |
| --- | ---: | ---: |
| 完整图层 JSON | 1494494 | 859422 |
| 首 30 行定位，详情改用摘要 | 29836 | 5382 |
| 按目标查完整详情 | 1471 | 864 |
| 相对右移 20 像素预览，完整树改用变化行 | 1494493 | 874 |
| Pi 自动选材新片首轮，6 段，无图片附件 | 71873 | 39488 |
| Pi 单对象精修 | 2730 | 2160 |
| Pi 整个合成范围精修 | 558489 | 442430 |

工具指标仅计图层结果 JSON，不含连接、窗口元数据或 MCP 信封。旧格式按原缩进与分页规则重建。Pi 在模型调用前截获提示词，测量不包含系统指令、图片、工具定义、输出与重试。不要按固定比例换算 token、费用或耗时。

摘要只供定位。详情、修改和预览基于同一版本。差量预览额外计算一次原始树，按同一帧逐行比较，增删或排序变化回退完整树。精修输入必须能逐行展开为原始对象，包含锁、素材选项和关键帧。模型能否正确使用简写仍需独立验证。

## 第二轮

在同一副本、同一帧复测。618 条媒体记录按顺序序列化的 SHA-256 为 `28513e7b2f7f5efce155f3e30d325950d30c6e9b8609f45c2a1ce4c63abe02a7`。基准还单独核对两条视频的内容摘要。

| Pi 输入，UTF-8 字节 | 首轮 | 第二轮 |
| --- | ---: | ---: |
| 自动选材新片 | 39488 | 24841 |
| 选区内按明确 ID 右移 20 像素 | 2160 | 0 |
| 全片范围内按明确 ID 右移 20 像素 | 442430 | 0 |
| 调整全片布局，保持所有图层可编辑 | 442444 | 370763 |

- 移动指令只匹配无历史、无引用或附件的单个明确 ID、方向和整数像素，且目标在范围内。匹配后直接生成 move 提议，通过原有校验、前后帧比较和确认流程。基准到渲染开始就停止，零表示没有模型请求。锁、前后画面和草稿不变性另用样例工程验证。
- 全片要求继续提供完整范围。template 表示相同字段的索引，不改变组件共享关系。基准反向展开模板、共同属性和素材选项，核对全部行。无附加元数据的连续同类素材可共享 kind，paths 中每条完整路径仍独立可用。
- 关键帧省略字段按单键默认值展开，重复对象仍按独立 ID 编译。40 个同构对象的固定对照样例为 11763 与 191 字节，仅代表等价写法的体积。真实模型采用率和质量需另测。
- 素材整理按单项内容、输入、模型和协议验证缓存，未命中项合为一次请求。编辑器按视频 URL、内容摘要和采样模式在页面内保留至多 12 份抽帧结果。首次取样在解码前后都校验，命中时仍核对内容。未预载的视频需要流式读盘。普通视频取 3 帧，参考视频取 8 帧，均未降低分辨率或取消成片验收。

## 第三轮

- 具名精修由 runtime/edit-context.mjs 的 editFocus 识别，runtime/assistant.mjs 的 refineLayers 控制补读。只对明确的单目标要求缩小读取，保留原始分镜或帧段边界，组内保留子层。needsContext 允许补读一次原范围。未追加用户要求时，补读不能扩大修改权限。跨对象比较和多轮对话沿用原范围。
- runtime/prompt-data.mjs 仅对完整连续编号的素材族使用区间描述。files 仍保留所有完整路径。会话中重复长字段指向原轮次，接受状态、顺序和不同文本不合并。
- runtime/visual-request.mjs 按内容和 MIME 类型合并相同素材预览。成片抽检始终独立保留。runtime/creation-defaults.mjs 对唯一匹配的重复图层声明展开 ID 模板，归位误放的运动采样步数，冲突继续报错。创建和重试都走相同的分层及画面验证。
- 离线基准第 12 帧的普通生成输入由 24841 降至 18364 字节，具名不透明度修改由 370793 降至 2305 字节。全片布局仍为 370763 字节。补读、历史和视觉附件测试见 runtime/test/prompt-data.test.mjs 和 runtime/test/assistant-ideas.test.mjs。

### 单次真实对照

使用同一份本地项目副本输入和 XUYE 的 alibaba/qwen3.8-flash。每组各一次有效响应，禁用工具，按模型接口从发出请求计至流结束，不含工程准备、渲染、重试或 Pi 启动时间。两组都使用同组相同的系统指令和用户要求，输出含推理 token。生成组统一 low，精修组默认。两次 Pi 请求触发自动重试后中止，一次较小输出上限的生成请求未获得完整正文与用量。这三次不计入下表。

| 任务 | 阶段 | 输入 token | 输出 token | 合计 | 首段正文 ms | 总时间 ms |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| 指定图层不透明度 72% | 第二轮 | 171180 | 109 | 171289 | 14941 | 15141 |
| 指定图层不透明度 72% | 第三轮 | 710 | 223 | 933 | 5410 | 5623 |
| 59 秒竖版气泡动画 | 第二轮 | 9732 | 4722 | 14454 | 42773 | 46140 |
| 59 秒竖版气泡动画 | 第三轮 | 7115 | 3464 | 10579 | 30072 | 33412 |

精修两次返回同一操作，工程提议验证只影响目标。生成使用原工程素材清单，要求深蓝背景、白色标题、粉色 PLAY、六枚独立漂浮气泡和 3×2 布局。第二轮首答的 editableSets.ids 为模板字符串，未通过原编译器，且 steps 误放到 motion 外。第三轮首答直接编译。另用修正后的解析器对两份回复做渲染对照，各有 9 层，六枚气泡逐一移动均只影响自身。1770 帧几何检查中两组均未越界，前组每帧至少一对气泡边界框相交，后组为零。另抽查 0、354、885、1415、1769 帧。边界框相交不等价于实际不透明像素遮挡。此单例不能证明整体画质或速度稳定改善。

用户项目、实际提示词、回复与预览图不入库。真实调用须重新取得当次授权。

## 第四轮

在仓库根目录按函数读取。省略函数名会列出符号与行号。同名时用 `函数名@起始行`。只解析源码，不执行目标文件。输出不含外部依赖和闭包上下文，修改前按需补查调用方和测试。

```sh
node scripts/source-context.mjs runtime/src/editor/assistant.mjs
node scripts/source-context.mjs runtime/src/editor/assistant-service.mjs modelPicker
node scripts/source-context.mjs runtime/assistant.mjs refineLayers finishRefinement
```

| 常见任务 | 第三轮整文件 | 第四轮相关模块 | 第四轮单函数输出 |
| --- | ---: | ---: | ---: |
| 模型选择 modelPicker | 50833 | 5378 | 1558 |
| 发送消息 sendTurn | 50833 | 37896 | 4027 |
| 模型请求 ask | 20546 | 3619 | 2111 |
| 精修范围 refineLayers | 20546 | 13192 | 1644 |
| 生成流程 generate | 21442 | 14040 | 10490 |

单位为 UTF-8 字节，单函数输出包含末尾换行。衡量的是单次定位需要读取的源码量。拆分和新增测试会增加仓库总体积。此表不代表实际开发会话的 token 或耗时。

| Bubble-Heart 第 12 帧离线输入 | 优化前 | 优化后 |
| --- | ---: | ---: |
| 整片生成 | 18364 | 13809 |
| 全片布局精修 | 370763 | 353597 |
| 指定两层不透明度 72% | 353639 | 2690 |
| 指定一层不透明度 72% | 2305 | 2305 |

单位为提示词 UTF-8 字节。双层对照取本轮已压缩关键帧、尚未收窄读取范围时的同一请求，目标为 wreath:se 和 wreath:sw。其余对照取第三轮。第 12、885、1769 帧均逐项校验素材和读入范围内的对象还原。未调用真实模型。

- 生成仅在节省字节时合并连续同目录素材。保留路径和顺序，带引用、必选或额外信息的记录保持完整。
- 精修仅提取同一对象长序列中逐帧相同的显式字段，保留帧号和差异。模型替换关键帧仍需返回完整数据。
- 多目标只识别明确列出的 2 至 16 个非组图层、同一数值的不透明度或缩放。含附件、历史、歧义或越界目标时保留原范围。请求补读不放宽写入范围。用户追加指令沿用原全范围重评流程。
