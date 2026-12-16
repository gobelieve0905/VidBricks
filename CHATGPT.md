# 在 ChatGPT 和 Studio 内使用

## 0.3.4 全 AI 客户端精细化编辑

内置 Pi 精修、应用级 MCP、CLI、Pi 扩展和 ChatGPT/Codex/Claude 本地插件共用 `applyRefineOperations` 校验及图层协议。先调用 `studio_guide` 读取精确的操作范围和关键帧示例。图层快照包含采样姿态、源帧、完整关键帧、裁剪、父子层级、层序、属性约束和共享 family。单实例属性用 layer patch；明确要求全 family 修改才用 component 操作。所有外部更改仍经 preview、revision 校验并进入 Studio 可撤销草稿。

## 0.3.2 从 AI 客户端安装 Studio 插件

打开 Studio「插件与工具」。这些插件在本机启动应用内置的 stdio 连接，配置不含工程路径，无需 Pi 或中转服务器。外部客户端可读取当前在线编辑窗口的图层、名称和内容，并写入草稿。模型处理工具结果仍遵循该客户端设置。

- ChatGPT 桌面端的 Codex 工作区或 Codex：选择「添加到 ChatGPT / Codex」，重启客户端，在支持本地市场的插件目录找到 Remotion Studio Agent 并安装。此操作合并个人目录，不更改账号、模型或其他插件。普通 ChatGPT 云端会话不支持本地 stdio；这里没有发布到公共商店或启用隧道。参见 https://developers.openai.com/codex/plugins/build/ 。
- Claude Desktop：选择「导出 Claude Desktop 扩展」，双击本机生成的 .mcpb，在 Claude 确认安装。
- Claude Code：选择「导出插件目录」，在客户端执行 `/plugin marketplace add <生成目录>`，然后 `/plugin install remotion-studio-agent@studio-local`。Codex CLI 可用 `codex plugin marketplace add <生成目录>` 及 `codex plugin add remotion-studio-agent@studio-local`。同一客户端只选一种方式即可。

先打开工程和 Studio 编辑页面，再让 AI「列出当前工程，读取指定工程中选中的图层，先预览不写入」。大工程可用 query、selectedOnly、offset、limit 筛选图层。切换工程不必重新安装。插件含本机应用路径，移动应用后请重新生成；不要把导出目录提交到仓库。


## 0.3.1 应用级连接（推荐）

1. 桌面端「插件与工具 → 复制应用 MCP 配置」，粘贴到支持 stdio 的客户端并重载。命令为 `mcp --app --stdio`，没有工程路径。旧版固定目录配置须替换一次。支持本地 Pi 的客户端也可以在扩展列表添加「复制 Pi 扩展路径」得到的文件；应用的 Pi 终端启动时自动加载扩展。扩展直接调用本机应用，无须 MCP 服务或项目目录。Node 插件可 `import {studio} from 'remotion-studio-agent/plugin'`。
2. `studio_projects` 列出运行中的工程与在线窗口，`studio_layers` 传 `project`（工程 ID）和 `windowId` 读取实时图层、当前帧、选区、草稿及 `revision`。同一工程开了多个窗口必须明确选择。只有已打开、接入图层协议的编辑窗口能接收修改，关闭后重新打开即可复用同一配置。
3. `studio_preview` 和 `studio_apply` 使用相同参数，例如 `{"project":"工程ID","windowId":"窗口ID","revision":"读取到的版本","frame":12,"action":"inside","ids":["cards:a:disc"],"target":"cards:b"}`。也可将 action、ids、target 换成 `"operations":[{"op":"move","id":"scene:title","value":[20,0]}]`。预览返回计算结果，确认后应用到草稿；浏览器可撤销、保存。已过期的版本请重新读取。播放时请指定预览时的帧。
4. Node 插件接口为 `studio.projects()`、`studio.layers(query)`、`studio.preview(query)`、`studio.apply(query)`。CLI 为 `studio-agent app projects` 或 `studio-agent app layers -`、`app preview -`、`app apply -`，从标准输入读取 JSON。旧 `layers` 和指定目录的 MCP 是离线源码工具，不读取实时草稿。


## 外部 AI 与可选 Pi 可以同时使用

桌面端可复制 MCP stdio 配置到支持本地工具的 Claude Desktop、Claude Code、Cursor、Codex 等客户端。配置中的工程目录由你选择。仅有 ChatGPT 官方客户端时，若不支持直接本机接入且要求无额外中转，请用工程文件或修改提议手动交换，不启用远程 MCP。Pi 的 Codex 授权不等同于官方 ChatGPT App 会话。Studio 不读取其他应用的登录状态。

外部工具可用 `video_layers` 获取前景优先列表，`video_edit_layers` 按 revision 暂存修改，再用 `video_proposal`、`video_apply`、`video_undo`。CLI 在工程根目录运行 `studio-agent layers list`，或把 JSON 传给 `studio-agent layers -` 的标准输入，例如 `{"revision":"上一步返回值","action":"inside","ids":["cards:a:disc"],"target":"cards:b"}`。不带 `--apply` 仅预览，写盘后重新读取 revision。也可以提供 `operations` 数组，如 `[{"op":"move","id":"scene:title","value":[20,0]}]`。操作基于已保存数据，切勿把未保存的浏览器画面当成磁盘状态。`studio-agent preview frame.png --frame=20` 和 `studio-agent render video.mp4` 仅在本机运行可信工程。

## Studio 可选 Pi 插件

本发行包通过 Pi 的模型接口支持 OpenAI API 模型，以及 Pi 提供的 ChatGPT / Codex 账号登录。运行：

```sh
remotion-studio-agent setup
```

在 Pi 输入 `/login`，选 OpenAI 的 API Key 或 OpenAI Codex 的账号登录方式，再用 `/model` 选择可用模型，按 `Ctrl+S` 保存默认。也可直接运行 `remotion-studio-agent setup --provider openai --api-key`，密钥通过终端的隐藏输入保存。对于账号登录，使用 setup 的交互菜单选择当前目录显示的 Codex 供应商。

Studio 的「Pi Agent → 响应模型」可选已经授权的 OpenAI 或 Codex 模型。生成命令可使用 `--model 供应商/模型ID` 指定。模型 ID、额度和供应商权限取决于实际账号，ChatGPT 订阅用量与 API 计费分别处理。本包不读取浏览器 Cookie、不代理账号凭据，也不保证第三方账号登录不会受到平台限制。

## 在 ChatGPT 内发起视频制作

使用随包 MCP Server。ChatGPT 自己负责分镜、编写 Remotion 源码和调用工程工具，无需再给 MCP 配置另一个模型 Key。插件内置 AI 和 ChatGPT MCP 可对同一个工程工作，应用时会检查文件冲突。

先在本机创建工程并启动 MCP：

```sh
remotion-studio-agent init ./my-video
remotion-studio-agent mcp ./my-video
```

默认监听 `127.0.0.1:43924`。MCP 连接信息保存在工程中的 `.remotion-agent-mcp-43924.json`，文件权限为仅本机用户可读写。连接路径含有随机访问凭据，禁止提交、截图或公开分享。停止服务后连接信息文件删除。每次启动会产生新路径，也可使用 `--token-file` 读取预先生成的 64 位十六进制随机凭据，以便自行管理稳定连接。

### 连接 ChatGPT

ChatGPT 云端需要可达的 HTTPS 服务或 OpenAI Secure MCP Tunnel。`http://localhost` 仅供本机客户端测试。账号和工作区需要允许自定义 MCP。

1. 优先用 OpenAI Secure MCP Tunnel 连接本机服务。隧道若使用 stdio，可执行 `remotion-studio-agent mcp /absolute/project --stdio`。若使用 HTTP，把私有连接信息中的完整地址填入隧道配置。
2. 也可把本机服务接到自己管理的 HTTPS 反向代理；将私有连接地址的主机部分替换为 HTTPS 主机，保留完整 `/mcp/<访问凭据>` 路径。路径凭据已经授权工程读写，此接入不另要求 OAuth。不要公开无保护的源目录服务，不要在代理日志中记录完整路径。
3. 在 ChatGPT 的 Plugins 页面添加 custom MCP server，填写名称，选择 Tunnel 或 HTTPS URL，连接并查看工具。部分账号界面显示为 Apps / Connectors，需要在设置中开启开发者模式，入口以实际账号为准。当前连接采用私有路径授权，选择 No authentication，而非填写 OpenAI API Key。
4. 在新会话中启用该 MCP / 插件，要求 ChatGPT 先读取 `video_guide`，列逐镜头对象清单，再逐文件 `video_stage`。查看 `video_proposal` 后确认 `video_apply`。
5. 在本机检查生成的依赖和 scripts，运行 `npm install`、`npm run check`、`npm run studio`。用 Studio 精修并保存，运行工程自己的 `npm run render` 导出。

MCP 工具包括 `video_guide`、`video_list`、`video_read`、`video_stage`、`video_proposal`、`video_apply`、`video_undo` 和 `video_check`。它们只能访问绑定目录的工程文本，不能读取账号凭据、穿过符号链接或执行 shell。`video_apply` 会把 AI 代码写进工程，执行这些代码前请检查。暂存和最后一次撤销记录在当前 MCP 进程内，重启服务后清空，已经应用的源码继续保留。

本包提供可直接连接的 MCP Server，不含已通过 OpenAI 商店审核的公开插件。安装 npm 包不会自动把它登记到个人 ChatGPT 账号。

官方接入文档 https://developers.openai.com/apps-sdk/deploy/connect-chatgpt
