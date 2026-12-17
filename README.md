<p align="center">
  <img src="assets/remotion-studio-agent-icon.svg" alt="VidBricks 应用图标" width="160" height="160">
</p>

<h1 align="center">VidBricks</h1>

<p align="center"><strong>简体中文</strong> · <a href="README.en.md">English</a></p>

<p align="center"><strong>在画布上选中对象，在时间轴上调整动画，保存后导出视频。</strong></p>

<p align="center">VidBricks 是基于 <a href="https://www.remotion.dev/">Remotion</a> 的代码视频编辑器，支持手动编辑和 AI 辅助创作。</p>

<p align="center">
  <a href="https://github.com/gobelieve0905/remotion-studio-agent/releases/latest"><img alt="最新版本" src="https://img.shields.io/github/v/release/gobelieve0905/remotion-studio-agent?display_name=tag&label=release"></a>
  <a href="https://github.com/gobelieve0905/remotion-studio-agent/stargazers"><img alt="GitHub stars" src="https://img.shields.io/github/stars/gobelieve0905/remotion-studio-agent?style=flat"></a>
  <a href="https://github.com/gobelieve0905/remotion-studio-agent/actions/workflows/release.yml"><img alt="发行包构建" src="https://img.shields.io/github/actions/workflow/status/gobelieve0905/remotion-studio-agent/release.yml?label=Release%20build"></a>
  <a href="https://github.com/gobelieve0905/remotion-studio-agent/releases/latest"><img alt="macOS Apple silicon" src="https://img.shields.io/badge/macOS-Apple%20silicon-111827"></a>
  <a href="https://github.com/gobelieve0905/remotion-studio-agent/releases/latest"><img alt="Windows x64" src="https://img.shields.io/badge/Windows-x64-0078D4"></a>
</p>

<p align="center">
  <a href="https://github.com/gobelieve0905/remotion-studio-agent/releases/latest"><strong>下载 VidBricks</strong></a> ·
  <a href="https://github.com/gobelieve0905/remotion-studio-agent/releases/latest/download/remotion-studio-refinement-skill-v0.4.2.zip"><strong>单独下载视频制作 Skill</strong></a> ·
  <a href="STUDIO-EDITING-V1.md">精细编辑协议</a> ·
  <a href="CHATGPT.md">AI 接入</a>
</p>

## 在 Studio 里编辑视频

新建工程或打开已有工程，点击「精修与对话」进入编辑区。手动编辑、预览、保存和导出都不需要 AI 账号。

| 操作 | 可以做什么 |
|---|---|
| 编辑画面 | 在画布或图层树中选中对象，修改文案、颜色和素材，调整位置与缩放。 |
| 管理图层 | 调整前后顺序、跨组移动、隐藏或锁定图层，也可以单独显示某一层。 |
| 复用组件 | 同一个组件可以在多个镜头中出现。修改共享默认值，或只覆盖某一次出现时的属性。 |
| 调整动画 | 拖动时间条改变入点和出点，修改位置、透明度关键帧和缓动曲线。 |
| 同步音效 | 将音效绑定到动作，调整动作时间时同步移动音效，背景音乐保持原位。 |
| 保存与导出 | 草稿支持撤销和重做。保存后，预览和导出使用同一份精修数据。 |

可编辑的对象和属性由工程声明。新建工程可以直接使用样板，已有 Remotion 工程可按[图层接口](LAYERS-V1.md)接入。

## 用 AI 创建工程或精修选区

通过[制作 Skill](#独立安装视频制作-skill) 或 [CLI](#从需求生成视频工程) 描述画面、时长和需要单独编辑的对象，生成可以在 Studio 中继续修改的 React 组件和 Remotion 工程。

已有工程可以在「插件与工具」中配置 Pi。在「对话」里描述跨镜头的改动，或选中图层、移动播放头，在「AI 精修要求」里说明具体调整。例如，三个章节都复用了同一个标题组件，可以这样修改第二章。

> 只把当前选中的标题改成“月球背面”。在第 48 帧把它向右移 12 像素，保留其他关键帧和另外两章的标题。

预览提议并核对影响范围，接受后改动进入草稿。可以继续手动调整，满意后再保存。详见[精细编辑协议](STUDIO-EDITING-V1.md)。

## 下载与安装

从 [最新 Release](https://github.com/gobelieve0905/remotion-studio-agent/releases/latest) 获取应用。每个版本都附带安装文件、更新说明及 SHA-256 校验值。

VidBricks 原名 Remotion Studio Agent。旧版本可能仍显示原名。为兼容现有工程和自动更新，安装路径、发行包文件名、CLI 命令和插件标识沿用原名，无需迁移工程。

| 下载项 | 适用平台 | 安装方式 |
|---|---|---|
| [macOS 一键安装 DMG](https://github.com/gobelieve0905/remotion-studio-agent/releases/latest/download/Remotion-Studio-Agent-0.4.2-mac-arm64.dmg) | macOS 13+，Apple 芯片 | 打开 DMG，将 App 拖入 Applications 后双击。免费 ad-hoc 签名不能消除 Gatekeeper 提示；首次启动请到“系统设置 → 隐私与安全性”选择“仍要打开”，或在 Finder 中按住 Control 点 App 并选择“打开”。 |
| [macOS 便携 ZIP](https://github.com/gobelieve0905/remotion-studio-agent/releases/latest/download/Remotion-Studio-Agent-0.4.2-mac-arm64.zip) | macOS 13+，Apple 芯片 | 解压后打开 `Remotion Studio Agent.app`。 |
| [Windows 安装版](https://github.com/gobelieve0905/remotion-studio-agent/releases/latest/download/Studio-0.4.2-win-x64-Setup.exe) | Windows 10/11 x64 | 双击安装程序，自动创建开始菜单和桌面快捷方式。再次运行新版安装包可覆盖升级，卸载入口位于系统应用列表。 |
| [Windows 便携版](https://github.com/gobelieve0905/remotion-studio-agent/releases/latest/download/Studio-0.4.2-win-x64-Portable.zip) | Windows 10/11 x64 | 完整解压后双击 `Studio.exe`，也可从 `Studio.cmd` 启动。 |
| [Remotion 视频制作 Skill ZIP](https://github.com/gobelieve0905/remotion-studio-agent/releases/latest/download/remotion-studio-refinement-skill-v0.4.2.zip) | 支持 Agent Skills 的 AI 客户端 | 解压后导入整个 `skills/remotion-studio-refinement/` 目录，保留 assets 和 references。 |
| [单文件 SKILL.md](https://github.com/gobelieve0905/remotion-studio-agent/releases/latest/download/remotion-studio-refinement-skill-v0.4.2.md) | 已有协议上下文的客户端 | 下载后按客户端的 Skill 安装方式添加。 |
| [SHA-256 校验和](https://github.com/gobelieve0905/remotion-studio-agent/releases/latest/download/SHA256SUMS.txt) | 所有下载包 | 下载后按文件名核对 SHA-256。 |
| [npm CLI 包](https://github.com/gobelieve0905/remotion-studio-agent/releases/latest/download/remotion-studio-agent-0.4.2.tgz) | Node.js 22.19+ | 下载后用 npm 全局安装，或添加到已有 Remotion 项目。 |

安装后应用首页有“自动更新”开关，默认关闭。开启后会定期检查 GitHub 最新正式版本、验证下载包 SHA-256，并在没有运行中的工程时自动安装。手动下载新版后，Windows 安装程序使用原安装位置覆盖升级；macOS 在 Applications 文件夹拖入新版 App 并选择“替换”。两端都会保留用户设置和工程目录。

## 快速开始

### 桌面版

在工程库顶部选择「简体中文」或「English」。应用会记住选择，新开的 Studio 会跟随桌面语言。要单独切换当前标签页，请打开「精修与对话」并使用导航栏右侧的语言菜单。先保存草稿并处理未发送的输入，再确认重新加载。

1. 安装后选择「新建工程」或「打开工程」，进入 Studio。
2. 点击「精修与对话」，在画布上选中标题，修改文案并拖动时间条调整显示时长。
3. 播放预览，确认效果后保存。使用工程的导出命令生成视频，标准样板可在工程根目录运行 `npm run render`。

预览和导出需要兼容浏览器，首次渲染可能需要下载浏览器。编辑面板默认在右侧，点击标题栏的「右侧栏」可切换到左侧或浮窗。

### 从需求生成视频工程

使用制作 Skill 时，当前 AI 可以直接在样板上制作视频，无需再次调用 Pi。使用下方独立的 AI 生成命令需要 Node.js 22.19+、npm、可用 Pi 和已配置的模型。手动编辑不需要这些前置条件。

```sh
npm install -g ./remotion-studio-agent-0.4.2.tgz
remotion-studio-agent setup
remotion-studio-agent generate ./my-video \
  --prompt "制作一条 5 秒的咖啡店开业短片，标题、背景和道具都要能单独编辑。"

cd my-video
npm run check
npm run studio
npm run render
```

用当前仓库的 CLI 可直接在需求里描述分层，也可以传入可选参数。下面的例子让第二镜头的背景和装饰合为一层，杯子单独细拆，其他镜头沿用 L1。

```sh
node bin.mjs generate ./coffee \
  --prompt "做一条 5 秒咖啡店短片，第一镜头展示店名，第二镜头展示冒着蒸汽的杯子。" \
  --layer-level L1 --layer-override "第二镜头=L0" --layer-override "第二镜头/杯子=L3"
```

`--layer-override` 可重复，路径从外到内用 `/` 隔开。同一范围只传一次。参数与 `--prompt` 或 `--brief` 均可配合使用，同范围的等级以参数为准。CLI 校验参数并把偏好交给模型，`check --layers` 检查工程结构，具体拆分效果仍需在 Studio 核对。

也可以用样板新建空工程：

```sh
remotion-studio-agent init ./my-video
cd my-video
npm install
npm run studio
```

### 导入已有 Remotion 工程

在工程根目录安装 CLI 包，并将入口替换成你的实际入口：

```sh
npm install -D /path/to/remotion-studio-agent-0.4.2.tgz
npx remotion-studio-agent studio src/index.ts
```

图层协议要求合成声明 `layerVersion: 1`、实际 `layerEntry`、稳定图层 ID，并让预览和渲染读取相同的 `layerFrame` 结果。迁移约束和完整示例见[图层接口](LAYERS-V1.md)及[制作 Skill](skills/remotion-studio-refinement/SKILL.md)。

### 导出指定合成

在已安装 CLI 的工程根目录运行以下命令，将 `Intro` 换成工程中的合成 ID。每次调用导出一个视频。

```sh
remotion-studio-agent render --composition Intro Intro.mp4
```

## Codex 插件

安装 VidBricks 桌面应用，并确保 Codex 可以运行 Node.js 22.19+ 的 `node`。插件自带编辑 Skill 和本地 MCP 配置，适用于所有已打开的工程，无需 Pi。以下两种安装方式任选一种。

1. **GitHub 插件市场**。在 Codex 中添加市场来源 `gobelieve0905/remotion-studio-agent`，再安装 VidBricks。Studio 的「复制 GitHub 市场地址」可复制仓库链接。
2. **插件 ZIP**。从 [GitHub Releases](https://github.com/gobelieve0905/remotion-studio-agent/releases) 下载 `remotion-studio-agent-codex.zip`，或在「插件与工具」中导出。将 ZIP 解压到固定目录，保留隐藏文件，在 Codex 添加这个本地市场并安装插件。

详见[两种方式的安装命令及验证方法](plugins/remotion-studio-agent/README.md)。如果只需 MCP，可在 Studio 复制 Codex MCP 配置，使用应用内置的 Node，无需另装插件。

标准工作流：

1. 读取 `studio_projects`，由用户指定工程和在线窗口。
2. 用 `studio_layers` 查看当前帧、选区、草稿 revision 和图层状态。
3. 用 `studio_preview` 预览精确修改；向用户说明影响范围。
4. 用户确认后调用 `studio_apply`；回到 Studio 撤销、重做或保存。

CLI、MCP、Pi 扩展、Node 插件和外部客户端共用图层操作与冲突保护。普通 ChatGPT 云端会话不能直接调用本机 stdio；VidBricks 不读取其他 App 的 Cookie，也不提供远程模型代理。参阅 [ChatGPT 与 MCP 接入说明](CHATGPT.md)。

## 独立安装视频制作 Skill

解压 ZIP 后，把整个 `skills/remotion-studio-refinement/` 导入支持 Agent Skills 的客户端。随附的 `assets/project/` 含可复制的新工程、锁文件和本地插件包。首次渲染仍需 Node.js、npm 和工程依赖。单文件版适用于已有工程或 CLI 的环境。

直接说“全片 L1，第二镜头的杯子 L3，背景 L0”即可。也可以只说“杯身和杯盖要能分开移动，背景合在一起”。等级控制可编辑范围，各档沿用相同画质要求。

| 等级 | 可单独编辑的内容 |
| --- | --- |
| L0 极速成片 | 整体场景，保留用户明确要求单改的对象 |
| L1 轻量分层（默认） | 背景、主体、关键文案和独立音轨 |
| L2 标准分层 | 各物件、文字块、特效组和出入场节奏 |
| L3 精细分层 | 嵌套部件及其独立变换、替换、调时和复制 |

镜头、组、对象都可以局部升降级，越具体的设置越优先。没有单独指定的内容继承上级设置。改稿保留已有图层 ID 和精修值，降级不会自动合并原有图层。

各档都将操作音效与配乐分开。比如拖动确认按钮的时间条，点击声会一起移动，配乐保持原位。用“复制完整动画”带上音效，或在音频面板单独调整音量与延迟。详见[音效绑定示例](LAYERS-V1.md#操作与-ui-音效)。

生成命令按需读取图层、变换、时间和内容协议。新样板的 `src/Stage.jsx` 处理 Studio 选择、图层变换、草稿和导出，常规制作只需改工程清单和 `src/art.jsx`。

- [下载完整 Skill ZIP](https://github.com/gobelieve0905/remotion-studio-agent/releases/latest/download/remotion-studio-refinement-skill-v0.4.2.zip)
- [只下载 SKILL.md](https://github.com/gobelieve0905/remotion-studio-agent/releases/latest/download/remotion-studio-refinement-skill-v0.4.2.md)

Skill 源码在 [`skills/remotion-studio-refinement/`](skills/remotion-studio-refinement/)，可通过 [`node scripts/package-skill.mjs`](scripts/package-skill.mjs) 单独重新打包。

## 轨道时长与动画

源码版新工程在图层属性中选择时间模式。标题、横幅适合“自适应停留”。例如出点由 62 延长到 177，11 帧的退场从第 51 帧改到第 166 帧。把音效同步设为“退场开始”，声音随退场移动。配乐保持独立。详见[动画与音效同步](LAYERS-V1.md#动画与音效同步)。

未启用动画接口的旧工程保持原有播放逻辑。新后台会校验新增的动画字段。若提示后台版本不同，请先保存所有编辑，按提示停止旧版后台再打开工程。在旧工程根目录用新版 CLI 运行以下命令，目录须在原工程之外且尚不存在。

```sh
remotion-studio-agent check --layers
remotion-studio-agent migrate-animation ../video-upgraded
cd ../video-upgraded
npm run check -- --edits
```

迁移会复制工程、打包当前运行时、用 npm 安装依赖并检查副本。跳过隐藏文件、依赖和常见构建目录，符号链接需先换成实际文件。副本默认用源素材裁剪。若原画面用图层源帧写死动画长度，可在迁移时追加 `--stretch 图层ID`，或在副本中切换“等比变速”。直接读取全局帧的旧组件需要改用图层时间。迁移不会重写自定义组件、混音或精修记录。

用 `npm run check -- --frames` 检查可信标准样板的实际画面，会运行工程组件并调用 Remotion 无头渲染器，首次可能需要下载浏览器。自建入口可用 `--edits` 做数据检查，并独立抽帧。生成命令在安装依赖后对声明了持续显示的图层自动抽帧，发现全透明样本时最多追加一次模型修正并复验。

## 文档索引

| 文档 | 内容 |
|---|---|
| [Studio 精细编辑协议](STUDIO-EDITING-V1.md) | AI 客户端的图层操作、关键帧、共享属性与预览流程 |
| [图层接口 v1](LAYERS-V1.md) | 工程清单、实例图层、层级与渲染运行时 |
| [内容接口 v1](CONTENT-V1.md) | 文案、颜色与素材替换 |
| [位置接口 v1](POSITION-V1.md) | 自绘对象的基础位置编辑 |
| [变换接口 v2](TRANSFORM-V2.md) | 组、子层与等比缩放 |
| [时间接口 v1](TIMING-V1.md) | 离散时间事件与音画联动 |
| [起步样板](starter/README.md) | 可运行的分层 Remotion 项目 |
| [视频工程制作 Skill](skills/remotion-studio-refinement/SKILL.md) | 生成与验收视频代码工程 |
| [客户端与 MCP 配置](CHATGPT.md) | 外部 AI、Pi、CLI 与 MCP 连接方法 |

## 开发

需要 Node.js 22.19+。运行测试并打包 npm 发行包：

```sh
npm ci
npm test
npm pack
```

macOS 桌面包在 macOS 上通过 `macos/package-release.sh` 生成 DMG 和便携 ZIP；图标源文件为 [`assets/remotion-studio-agent-icon.svg`](assets/remotion-studio-agent-icon.svg)。Windows x64 包由 `windows/build.ps1` 构建。推送 `v*` tag 后，GitHub Actions 并行构建 macOS/Windows 安装包，并在两者完成后生成 SHA-256 清单。

Windows CI 会检查工程库布局、工程操作、浏览器输入、安装包和快捷方式。不同屏幕缩放下的显示效果与系统拖放仍需在对应设备上验证。macOS 包为本机签名，尚未公证。当前公开仓库没有声明 OSI 开源许可证；公开可见不代表获得再分发授权。

## 贡献与支持

- [参与贡献](CONTRIBUTING.md)
- [报告问题](https://github.com/gobelieve0905/remotion-studio-agent/issues/new?template=bug_report.yml)
- [提出功能建议](https://github.com/gobelieve0905/remotion-studio-agent/issues/new?template=feature_request.yml)
- [提交其他反馈](https://github.com/gobelieve0905/remotion-studio-agent/issues/new?template=other.yml)
- [安全政策](.github/SECURITY.md) · [私下报告安全问题](https://github.com/gobelieve0905/remotion-studio-agent/security/advisories/new)

## 隐私

VidBricks 不读取其他客户端的 Cookie、会话或登录凭据，也不提供模型代理。AI 使用对应客户端自己的账号和模型。工程、草稿及本地会话存放于用户选择的目录或本机应用数据目录。请勿提交账号配置、密钥、私人视频工程、QA 数据或本地构建包。
