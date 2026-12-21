# VidBricks 的 AI 接入与精修

## 使用自己的 Agent

在 VidBricks 里选择已安装的客户端，或通过 Agent APP / Terminal 把当前任务交给日常使用的原会话。无需在 VidBricks 登录模型账号。连接已有客户端、手工添加路径、WSL 和会话续接请参阅[原生 Agent 使用说明](docs/native-agents.md)。

选中组件后，客户端能取得当前选区、播放头和未保存草稿。整片制作与精修共用制作工具。可以在工作区编写脚本、处理素材、指定观察帧、检查错误和继续修改。可调用 `video_workspace` 的 `status` 查询能力。参阅[脚本与工作区](skills/vidbricks/references/workspace.md)。

## 在 Codex 中安装 VidBricks 插件

先安装 VidBricks 桌面应用。插件需要 Codex 能从 PATH 运行 Node.js 22.19+ 的 `node`。插件内含编辑 Skill 和本地 MCP 服务的启动配置，无需额外的模型账号或中转服务器。插件可以读取已打开窗口的选区、图层和内容，在确认后将修改写入可撤销的草稿。模型如何处理工具结果取决于 Codex 的设置。

**GitHub 插件市场**。在 Codex 的插件市场添加 GitHub 来源 `gobelieve0905/VidBricks`，然后安装 VidBricks。也可以在终端运行以下命令。

```sh
codex plugin marketplace add gobelieve0905/VidBricks
codex plugin add vidbricks@vidbricks
```

**插件 ZIP**。从 GitHub Releases 下载 `VidBricks-Codex.zip`，或在 VidBricks 的「插件与工具」中导出。解压到单独的长期保留目录，保留隐藏文件。用 Codex 添加该本地目录并安装插件，或在解压后的目录中运行以下命令。

```sh
codex plugin marketplace add .
codex plugin add vidbricks@vidbricks
```

只需选择一种来源。运行 `codex plugin list --marketplace vidbricks --json`，检查 installed 和 enabled 均为 true。打开 VidBricks 工程和编辑页面，再在 Codex 新对话里要求「调用 studio_projects 列出打开的工程，只读不修改」。若使用便携版或自定义安装目录，请查看[插件说明](plugins/vidbricks/README.md)。

**仅连接 MCP**。如果无法运行系统 Node 或仅需工具，可在 VidBricks 点击「复制 Codex MCP 配置」，将 TOML 片段合并到 Codex 的 `~/.codex/config.toml`，重载后用 `codex mcp list` 验证。该配置直接调用应用内置 Node，移动应用后需重新复制。已装插件时无需再配置同名服务。VidBricks 不修改用户的插件市场、账号或客户端配置。

## 应用级连接

1. 桌面端「插件与工具 → 复制应用 MCP 配置」可导出客户端配置。命令为 `mcp --app --stdio`，无需绑定工程路径。支持 Pi 扩展的客户端可以选用「复制 Pi 扩展路径」提供的工具扩展。Node 插件可 `import {studio} from 'vidbricks/plugin'`。
2. 只有一个窗口时，直接调用 `studio_selection` 获取工程、窗口、合成、画布、当前帧、选区以及版本号。存在多个窗口时使用 `studio_projects` 选择目标，传入 `project` 和 `windowId`。`studio_layers` 可继续查询实例，`video_*` 制作工具可读写当前工作稿。
3. `studio_preview` 和 `studio_apply` 使用相同参数，例如 `{"project":"工程ID","windowId":"窗口ID","revision":"读取到的版本","frame":12,"action":"inside","ids":["cards:a:disc"],"target":"cards:b"}`。也可将 action、ids、target 换成 `"operations":[{"op":"move","id":"scene:title","value":[20,0]}]`。预览返回计算结果，确认后应用到草稿；浏览器可撤销、保存。已过期的版本请重新读取。播放时请指定预览时的帧。
4. Node 插件可用 `studio.tools()` 查看目录，用 `studio.tool(name, args)` 调用窗口制作工具。简写接口为 `studio.selection()`、`studio.projects()`、`studio.layers(query)`、`studio.preview(query)`、`studio.apply(query)`。CLI 为 `vidbricks app selection`、`vidbricks app projects` 或 `vidbricks app layers -`、`app preview -`、`app apply -`，从标准输入读取 JSON。旧 `layers` 和指定目录的 MCP 是离线源码工具，不读取实时草稿。


在已有会话中收到 `studio_task` 短指令时，使用同一 `ticket` 调用 `request` 获取原话、选区和附图，用 `list` 或 `help` 查询所需工具。通过这一入口访问的候选由用户在编辑器中取回和确认。请勿把临时凭据写进工程或共享配置。

## 从客户端操作磁盘工程

工程 MCP 直接绑定一个目录。分镜、脚本、绘制和修订由调用端决定。VidBricks 不读取其他应用的登录状态。仅使用无法直接访问本机的云端客户端时，可通过文件或提议交换。协议连接需要访问本机的受信客户端或自行部署的连接通道。

先在本机创建工程并启动 MCP：

```sh
vidbricks init ./my-video
vidbricks mcp ./my-video
```

默认监听 `127.0.0.1:43924`。MCP 连接信息保存在工程中的 `.vidbricks-mcp-43924.json`，文件权限为仅本机用户可读写。连接路径含有随机访问凭据，禁止提交、截图或公开分享。停止服务后连接信息文件删除。每次启动会产生新路径，也可使用 `--token-file` 读取预先生成的 64 位十六进制随机凭据，以便自行管理稳定连接。

### 连接 ChatGPT

ChatGPT 云端需要可达的 HTTPS 服务或 OpenAI Secure MCP Tunnel。`http://localhost` 仅供本机客户端测试。账号和工作区需要允许自定义 MCP。

1. 优先用 OpenAI Secure MCP Tunnel 连接本机服务。隧道若使用 stdio，可执行 `vidbricks mcp /absolute/project --stdio`。若使用 HTTP，把私有连接信息中的完整地址填入隧道配置。
2. 也可把本机服务接到自己管理的 HTTPS 反向代理；将私有连接地址的主机部分替换为 HTTPS 主机，保留完整 `/mcp/<访问凭据>` 路径。路径凭据已经授权工程读写，此接入不另要求 OAuth。不要公开无保护的源目录服务，不要在代理日志中记录完整路径。
3. 在 ChatGPT 的 Plugins 页面添加 custom MCP server，填写名称，选择 Tunnel 或 HTTPS URL，连接并查看工具。部分账号界面显示为 Apps / Connectors，需要在设置中开启开发者模式，入口以实际账号为准。当前连接采用私有路径授权，选择 No authentication，而非填写 OpenAI API Key。
4. 在新会话中启用该 MCP / 插件，让 ChatGPT 读取一次 `video_guide` 的 `skill` 文档，按独立编辑需求确定图层，复用样板并用 `video_stage` 暂存需要改动的文件。仅在需要时读取相应协议。查看 `video_proposal` 后确认 `video_apply`。
5. 在本机检查生成的依赖和 scripts，运行 `npm ci --ignore-scripts`、`npx --no-install vidbricks prepare`、`npm run check`、`npm run studio`。用 VidBricks 精修并保存，运行工程自己的 `npm run render` 导出。

用 video_guide 读取共用 Skill，根据用户的要求、SKU 和参考视频分层。video_task、video_assets、video_context 和 video_resources 可查询当前工程，video_frames 自选素材、合成、事件、区间或图层，video_audio 查混音。video_compute、video_append 和 video_patch 用于批量计算与增量创作。直接发起工程任务可以用 video_begin 传用户原话、规格和素材路径。通过 studio_task 取得的窗口任务已经包含原始要求和选区。所有入口共用 scene.json、drawings/、分层、条件控件和音轨。video_write 暂存，可用 chunk 分段。可用 video_verify 检查工作稿。耗时检查支持 background 为 true，再用检查凭据轮询。video_check({render:true}) 检查暂存稿的实际画面。直接操作工程时，展示 video_proposal，用户确认后用 video_apply 写入工程。通过 studio_task 工作时，交由用户在窗口取回、应用和保存。工程工具仅处理绑定工程，可用 video_run 运行工作区脚本。不要在请求中填写账号密钥。执行新源码前审查改动。

本包提供可直接连接的 MCP Server，不含已通过 OpenAI 商店审核的公开插件。安装 npm 包不会自动把它登记到个人 ChatGPT 账号。

官方接入文档 https://developers.openai.com/apps-sdk/deploy/connect-chatgpt
