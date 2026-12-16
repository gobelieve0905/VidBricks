# Remotion Studio Agent

**把 Remotion 工程变成可视化、可逐层精修、可由 AI 协作编辑的视频工作区。**

Remotion Studio Agent 是 macOS 与 Windows 桌面编辑器，也提供命令行、Pi 扩展、应用级 MCP 和外部 AI 客户端插件。没有配置 AI 时，仍可手动打开、编辑、保存和导出工程。

[下载最新版本](https://github.com/gobelieve0905/remotion-studio-agent/releases/latest) · [单独下载视频工程 Skill](https://github.com/gobelieve0905/remotion-studio-agent/releases/latest/download/remotion-studio-refinement-skill-v0.3.4.zip) · [浏览编辑协议](STUDIO-EDITING-V1.md) · [查看接入说明](CHATGPT.md)

## 下载

| 平台 / 文件 | 下载 | 说明 |
|---|---|---|
| macOS Apple 芯片 | [Studio 0.3.4 macOS arm64](https://github.com/gobelieve0905/remotion-studio-agent/releases/latest/download/Remotion-Studio-Agent-0.3.4-mac-arm64.zip) | macOS 13 或更新版本。应用使用本机临时签名，尚未经过 Apple 公证。首次打开若被系统拦截，请在 Finder 中右键应用并选择“打开”。 |
| Windows x64 | [Studio 0.3.4 Windows x64](https://github.com/gobelieve0905/remotion-studio-agent/releases/latest/download/Studio-0.3.4-win-x64.zip) | 解压后运行 `Studio.cmd`。随包包含 Node 和 Remotion 样板依赖。首次打开可信工程时，可按提示安装工程依赖。 |
| 独立视频工程 Skill | [Skill 与所需接口、样板 ZIP](https://github.com/gobelieve0905/remotion-studio-agent/releases/latest/download/remotion-studio-refinement-skill-v0.3.4.zip) · [仅 Skill 文件](https://github.com/gobelieve0905/remotion-studio-agent/releases/latest/download/remotion-studio-refinement-skill-v0.3.4.md) | ZIP 保留目录结构并包含 Skill 引用的接口文档及样板。可下载后单独安装到支持 Agent Skills 的 AI 客户端。 |
| 命令行发行包 | [npm tarball](https://github.com/gobelieve0905/remotion-studio-agent/releases/latest/download/remotion-studio-agent-0.3.4.tgz) | 需 Node.js 22.19+ 和 npm。 |

所有版本的校验和列在 GitHub Release 页面。公开仓库表示源码可见，不代表授予重新分发许可；请在分发前确认权利归属。

## 功能

- 图层时间轴：实例化图层、稳定 ID、前后层级、父子组、预合成、隐藏、锁定、独立副本和 Solo 预览。
- 精细动画：位置、缩放、透明度、入出点、时间偏移、逐帧关键帧和插值曲线。
- 组件编辑：共享 family 属性与单实例覆盖分开保存；可选择视觉副本、完整动画副本或脱离共享组件的副本。
- 一致的编辑流程：Pi 与外部 AI 使用相同精修数据、revision 检查和属性校验。外部修改先预览，再应用到 Studio 草稿；Studio 提供撤销、重做和显式保存。
- 多种 AI 接入：可选内置 Pi、Pi 扩展、应用级 MCP、CLI、Node 插件，以及 ChatGPT/Codex/Claude 的本地客户端插件。
- 离线编辑：手动编辑与保存不依赖 AI 账号或模型。新建标准样板使用随包 Remotion 依赖。

桌面应用级连接要求目标工程已在 Studio 打开。调用必须明确指定工程 ID 和编辑窗口，服务不会根据前台窗口猜测目标。详见 [AI 客户端接入](CHATGPT.md) 与 [精细编辑协议](STUDIO-EDITING-V1.md)。

## 安装与使用

### 桌面应用

1. 从上面的 Release 下载对应平台压缩包并解压。
2. 启动 Remotion Studio Agent，选择“打开工程”或“新建工程”。也可把工程目录、`package.json` 或 `remotion-agent-project.json` 拖入窗口。
3. 在浏览器 Studio 中编辑图层，使用“保存精修”保存，然后通过工程自己的 Remotion 命令预览或导出。
4. 如需 AI，打开“插件与工具”配置 Pi 或添加外部客户端。AI 未配置时，手动编辑功能仍可用。

### npm / 命令行

```sh
npm install -g ./remotion-studio-agent-0.3.4.tgz
remotion-studio-agent init ./my-video
cd my-video
npm run check
npm run studio
npm run render
```

从需求生成新视频工程需要已配置 Pi 和一个可用模型：

```sh
remotion-studio-agent setup
remotion-studio-agent generate ./my-video --prompt "制作一条 5 秒的咖啡店开业短片，标题、背景和道具分别可编辑。"
```

已有 Remotion 工程可在其根目录添加插件包，再按实际入口启动：

```sh
npm install -D /path/to/remotion-studio-agent-0.3.4.tgz
npx remotion-studio-agent studio src/index.ts
```

工程运行时与图层协议见 [图层接口 v1](LAYERS-V1.md)。创建可精修视频工程时，也可单独下载 [Remotion Studio Refinement Skill](https://github.com/gobelieve0905/remotion-studio-agent/releases/latest/download/remotion-studio-refinement-skill-v0.3.4.zip)。

## AI 客户端

Studio「插件与工具」页面可添加 ChatGPT 桌面端 Codex 插件、导出 Claude Desktop 扩展或复制应用级 MCP 配置。应用级工具一次连接整个 Studio Agent，不需要为每个工程配置，也不要求安装 Pi。普通 ChatGPT 云端对话不能直接访问本机 stdio；此发行版不会为此启用第三方隧道或模型中转。

客户端先读取 `studio_projects`，明确选择工程和窗口，调用 `studio_layers` 读取当前草稿，再使用 `studio_preview` 检查修改；用户确认后调用 `studio_apply`。更改进入 Studio 撤销历史，保存仍在 Studio 完成。CLI 和 Node API 使用同一应用服务。

## 下载独立 Skill

[直接下载 ZIP](https://github.com/gobelieve0905/remotion-studio-agent/releases/latest/download/remotion-studio-refinement-skill-v0.3.4.zip)。它包含 `skills/remotion-studio-refinement/SKILL.md` 及所需图层、内容、变换、时间协议和样板文件，可脱离完整桌面应用安装或导入 AI 客户端。

[单独下载 SKILL.md](https://github.com/gobelieve0905/remotion-studio-agent/releases/latest/download/remotion-studio-refinement-skill-v0.3.4.md) 适合已具备协议上下文的客户端。建议一般用户下载 ZIP，避免 Skill 的相对链接和接口约束缺失。

## 文档

- [AI 客户端接入](CHATGPT.md)
- [跨 Pi、CLI、MCP 和插件的精细编辑协议](STUDIO-EDITING-V1.md)
- [图层接口 v1](LAYERS-V1.md)
- [内容接口 v1](CONTENT-V1.md)
- [位置与缩放接口](POSITION-V1.md) 和 [变换 v2](TRANSFORM-V2.md)
- [时间接口 v1](TIMING-V1.md)
- [可运行起步样板](starter/README.md)
- [视频工程制作 Skill](skills/remotion-studio-refinement/SKILL.md)

## 开发与发布

需要 Node.js 22.19+。在 Windows x64 上运行 `windows/build.ps1` 构建便携包；GitHub Actions 会在发布版本 tag 时构建并附加 Windows x64 ZIP。macOS 桌面包使用 `macos/build.sh`。可通过 `node scripts/package-skill.mjs` 生成可单独下载的 Skill ZIP 和 Markdown 文件。

```sh
npm ci
npm test
npm pack
```

Windows 仍需 Windows 实机验收，尤其是拖放、中文路径、依赖安装、浏览器渲染和卸载。Windows Release 包由 Windows CI 生成，当前未完成实机验收。版本相关限制与构建来源会列在对应 Release 页面。

## 隐私与数据

Studio Agent 不读取其他客户端的 Cookie 或会话，不提供模型代理。AI 客户端仍使用各自选择的模型和账号。项目工程、草稿和本地会话保存在用户选择的本机目录；请不要把密钥、账号配置、个人工程、QA 数据或本机构建产物提交到公共仓库。
