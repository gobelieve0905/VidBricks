# VidBricks 本地开发约定

## 工作原则

- 使用中文沟通。保留已有未提交改动。创建分支、提交、推送和发布均需当次明确授权。
- 不得未经当次授权退出或终止 CC Switch、Google Chrome。禁止通过任何方式向飞书发送消息。
- 桌面改动同步检查 macOS 与 Windows，交付说明各端验证和未验证项。

## 必须遵守

- 开发、设计、依赖、服务、打包和导出前按 [商业化与第三方权利审查](docs/commercial-review.md)核对来源与用途。保留合法商业授权路径，不擅自修改许可或接受额外条款。默认独立实现，复用须核对具体授权并落实义务。交付说明第三方变化及未决项。
- 真实模型测试、探测或排障须取得当次明确授权，说明模型、目的、次数和费用范围。默认用本地模拟和固定数据，先确认无真实模型回退。
- 提交前阅读 [CONTRIBUTING.md](CONTRIBUTING.md) 的“提交拉取请求”。标题使用 `类型: 简体中文标题`，空一行后以 `- ` 分条写中文正文。类型限 feat、fix、ui、chore、docs、test、ci。保留钩子，核对暂存内容。
- 按 [热更新规则](docs/hotfix.md)判断更新方式并在交付中说明。仅文档或测试且不影响交付时无需发布。发布仍需当次授权。
- 构建验收复用固定目录，先核对残留。收尾检查 qa、releases、缓存及临时目录，清理本轮确认归属的产物。保护用户工程、素材、设置和正式安装，不跟随符号链接。

## 按需读取

- AI 与工具开发按[入口和消耗基线](docs/context-budget.md)定位代码与回归测试。大文件用 `node scripts/source-context.mjs 文件 [函数名]` 查看索引或函数。
- 界面设计先看 [DESIGN.md](DESIGN.md) 索引，选择相关主题。
- 创作功能看 [创作协议](docs/ai-creation-v1.md)，需核对进度时看 [开发清单](docs/ai-creation-todo.md)。
- 精修、分层和资源按需看 [精修协议](STUDIO-EDITING-V1.md)、[分层协议](LAYERS-V1.md)、[资源协议](docs/resources-v1.md)。
- 历史验收记录位于 docs/history 和 docs/vidbricks.local，按需读取。无需遍历 README、QA 或历史文档。
