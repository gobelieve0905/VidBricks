# 参与贡献

感谢你帮助改进 VidBricks。若改动会影响工程格式、编辑行为或多个平台，请先[发起讨论](https://github.com/gobelieve0905/VidBricks/issues/new/choose)，说明使用场景和兼容性要求。

## 提交反馈

- [报告问题](https://github.com/gobelieve0905/VidBricks/issues/new?template=bug_report.yml)时，请描述实际现象，注明操作系统及版本。复现步骤、截图和应用版本有助于定位问题。
- [提出功能建议](https://github.com/gobelieve0905/VidBricks/issues/new?template=feature_request.yml)时，说明你希望实现的效果即可。
- 使用疑问和文档纠错请选[其他反馈](https://github.com/gobelieve0905/VidBricks/issues/new?template=other.yml)。
- 安全问题请按[安全政策](.github/SECURITY.md)私下报告。

公开反馈前，请遮挡私人项目名称、本地路径、账号、令牌和私人素材。请勿上传真实用户的精修文件或凭据。

## 商业化与第三方权利

设计功能、编写代码或参考其他项目之前，先按[商业化与第三方权利审查](docs/commercial-review.md)核对来源、具体版本和预期用途。贡献须与 [AGPL-3.0 许可](LICENSE)及预期交付方式兼容。第三方权利仍按各自条款处理。只借鉴行为时请独立实现，复用文件或片段时请附许可依据及所需声明。不要公开提交私人合同、密钥或未获授权的材料。

## 每次开发与评审

动手前必须通读并遵守 [Agent 理解与创作自由度十条禁令](docs/agent-freedom.md)。说明用户要完成的操作、允许变化的内容、必须保留的能力和相关条款。评审时逐条核对实际结果，列出前后证据、平台与未验证项。纯文档等不影响运行行为的改动可说明原因。不得用速度或成本收益抵消能力退化。

当前问题见[十二项排查](docs/agent-freedom-audit.md)，实施次序和验收场景见[优化方案](docs/agent-freedom-plan.md)。

## 本地开发

安装 Node.js 22.19 或更高版本及 npm，在仓库根目录运行以下命令。

```sh
npm ci
node bin.mjs prepare
npm test
```

包含画面验证的用例需要独立的无头渲染器。`prepare` 首次使用时会下载并校验对应平台的渲染工具，已有工具可直接复用。原生客户端测试使用本地固定响应，不需要登录、指定模型或安装 Agent。

修改 App、Skill、渲染器或模型上下文时，日常开发可只跑相关用例。需要完整验收时按[创作自由与精修回归](docs/creative-freedom.md)运行 `npm run test:freedom`。新增可调参数或压缩方式时，覆盖真实输出、手调保护和未修改区域。

### 打测试包

测试包的 Git 标签采用 `test/<版本>-test-p<序号>.<YYYYMMDD>.<提交短哈希>`。日期按北京时间，序号按产品版本递增，提交取 HEAD 的前 7 位。文件名和界面保留 `test/` 后的完整版本。

已有标签时运行 `npm run package:test -- --tag <完整标签>`。脚本核对标签、版本和 HEAD，拒绝覆盖已有输出。直接运行 `npm run package:test` 时，按本地同版本 Git 标签与 `qa/test-packages/` 已有目录中的最大序号加一。只需工具时加 `--tools-only`。打包命令不创建、修改或推送 Git 标签。

推送 `test/*` 标签只构建测试包，正式发布仅接受 `v*` 标签。手动运行 GitHub Actions 时选中测试标签即可沿用该编号，分支预览使用工作流运行编号辅助分配序号。macOS 与 Windows 共用同一标识。桌面端「版本诊断」、编辑器「帮助」和 CLI 的 `--version` 可查看完整版本。`vidbricks runtime-info <工程目录>` 可比对当前运行时与工程自带的 CLI。

### 构建 macOS 应用

需要 Xcode 命令行工具。构建脚本从 `releases/` 读取 npm 包，应用输出路径应指向尚不存在的位置。

```sh
mkdir -p releases
npm pack --pack-destination releases
bash macos/build.sh
```

图标源文件为 [SVG](assets/vidbricks-icon.svg)。在 macOS 上运行 `node scripts/build-icons.mjs` 可同时生成 macOS 和 Windows 图标。

### 构建 Windows 应用和独立 Skill

- 在 Windows x64 上使用 PowerShell 运行 `.\windows\build.ps1`，并在 Windows 上验证安装和运行效果。
- 在仓库根目录运行 `node scripts/package-skill.mjs` 可单独打包视频制作 Skill。

## 提交拉取请求

首次克隆仓库后，在仓库根目录运行 `git config --local core.hooksPath .githooks` 启用提交信息校验和组件库私有文件的提交、推送检查。可用 `git config --get core.hooksPath` 确认结果为 `.githooks`。钩子会拒绝不符合下述格式的提交；请编辑提交信息后重试，不要使用 `--no-verify` 绕过校验。

- Git 提交标题必须使用简体中文，并固定为 `类型: 中文标题` 格式。类型使用小写英文前缀 `feat`、`fix`、`ui`、`chore`、`docs`、`test` 或 `ci`，冒号后恰好一个空格；中文标题应概括实际改动，不得使用全英文标题。代码标识符、文件名、产品名及必要技术术语可保留原文。
- 每次提交信息必须包含标题和详细正文，标题与正文之间空一行。正文使用简体中文分条说明实际改动，每条以 `- ` 开头；即使只有一项改动也必须写正文。
- 示例：

  ```text
  fix: 修复 Windows 界面渲染问题

  - 修复按钮在特定窗口尺寸下的显示异常
  - 补充对应平台的验证说明
  ```

- 说明修改原因、用户可见的变化和验证步骤，列出已测平台，区分自动化检查与实机验证。
- 保持图层 ID 稳定，保留修订版本检查，确保已有精修数据可用，预览与渲染结果一致。
- 修改协议或包格式时，同步更新文档和测试样例，注明迁移步骤及兼容性限制。
- 按[审查记录](docs/commercial-review.md#审查记录)说明第三方来源、授权和实际交付范围。依赖升级、原有工具改为随包分发、改为在线服务或改变输出内容同样需要复核。
- 仅包含相关源码、协议、测试样例和可复现的构建脚本。请勿提交凭据、模型密钥、私人工程、本地 `qa/` 和 `releases/` 内容、应用包或生成的媒体文件。

## 在 GitHub Actions 预览中英文界面

打开[独立编辑验收与发布](https://github.com/gobelieve0905/VidBricks/actions/workflows/release.yml)，点击 **Run workflow**，选择包含改动的分支并运行。手动运行只做验收和打包，不会发布 Release。

在运行摘要中按平台下载文件，保留期为 7 天。

- `preview-*-screens-test-p*` 包含工程库和 VidBricks 的简体中文、英文截图。若任务失败，可能只保留部分截图。
- `preview-*-packages-test-p*` 包含该平台验收通过的安装包和便携版。解压后可自行切换语言，检查布局与偏好保存。

## 版本发布

发布前按平台核对实际文件、依赖及随附声明。未解决的授权缺口不得进入对应发行包、补丁或服务。

按[默认更新策略](docs/hotfix.md#默认更新策略)选择发布方式。热更新使用签名累积补丁，无需发布标签。

完整升级的发布标签采用 `vX.Y.Z` 格式。GitHub Actions 构建 macOS arm64 和 Windows x64 安装包及便携版，打包独立 Skill，并生成 SHA-256 校验清单。确认 Windows 运行效果前仍需实机验证。

[返回项目首页](README.md)
