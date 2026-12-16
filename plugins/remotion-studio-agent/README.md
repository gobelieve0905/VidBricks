# Remotion Studio Agent for Codex

在 Codex 中查看 Studio 的实时选区、图层和关键帧。修改先预览，确认后进入可撤销的草稿。保存仍在 Studio 中完成。

## 准备

安装 Remotion Studio Agent 桌面应用，并确保 Codex 能从 PATH 运行 Node.js 22.19+ 的 `node`。无需 Pi、第三方配置管理器或额外的模型密钥。插件通过本地 stdio 调用应用自带的 MCP 服务。

默认查找 macOS 的 `/Applications/Remotion Studio Agent.app`、`~/Applications/Remotion Studio Agent.app`，或 Windows 的 `%LOCALAPPDATA%\Programs\Remotion Studio Agent`。使用便携版或自定义目录时，在启动 Codex 前将环境变量 `REMOTION_STUDIO_AGENT_DIR` 设为 .app 或包含 runtime 和 agent 的 Windows 应用目录的绝对路径。

## 安装方式一 · GitHub 插件市场

在 Codex 的插件市场添加 GitHub 来源 `gobelieve0905/remotion-studio-agent`。选中 Remotion Studio Agent 市场，再安装同名插件。也可以在终端运行以下命令。

```sh
codex plugin marketplace add gobelieve0905/remotion-studio-agent
codex plugin add remotion-studio-agent@remotion-studio
```

## 安装方式二 · ZIP

下载 `remotion-studio-agent-codex.zip`，或在 Studio 中点击「导出 Codex 插件 ZIP」。将压缩包解压到单独的长期保留目录，保留隐藏文件。在 Codex 中添加本地市场时选择含本说明和 `.agents` 的目录，再安装插件。也可以在该目录打开终端，执行以下命令。

```sh
codex plugin marketplace add .
codex plugin add remotion-studio-agent@remotion-studio
```

两种方式只选一种。若已添加同名市场，请先核对来源。更换来源时，先在 Codex 中移除旧市场，再添加新来源。

## 验证

运行 `codex plugin list --marketplace remotion-studio --json`，确认插件的 installed 和 enabled 均为 true。运行 `codex mcp list` 确认 studio 已启用。导入市场本身不会启用插件。

在 Studio 中打开工程并保持浏览器编辑页在线，在 Codex 新对话中输入「调用 studio_projects 列出打开的工程，只读取，不修改」。如需排查启动问题，请检查 Node.js 和应用目录。已用插件连接时无需重复添加同名 MCP。
