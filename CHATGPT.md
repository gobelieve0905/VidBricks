# VidBricks 的 AI 接入与精修

## 内置 Pi 自主制作

在 AI 助手中沿用已配置的 Pi 模型。整片制作自动加载 VidBricks Skill，与外置插件使用同一套制作工具。模型按用户要求自主查看参考视频和 SKU、编写制作脚本、组织图层、检查工作稿及修订。应用前可以查看提议和手动修改的冲突。外部客户端需要连接制作工具才能直接读取窗口和实际画面。

内外两端都可用 video_workspace 保存脚本、选帧和中间结果，video_run 运行 JS、TS 或本机已支持的隔离程序，video_stage_file 把生成的源码交给草稿写入工具。用 video_workspace 的 status 查当前能力，操作示例见[脚本与工作区](skills/vidbricks/references/workspace.md)。

## 在 Codex 中安装 VidBricks 插件

先安装 VidBricks 桌面应用。插件需要 Codex 能从 PATH 运行 Node.js 22.19+ 的 `node`。插件内含编辑 Skill 和本地 MCP 服务的启动配置，不需要 Pi 或中转服务器。插件可以读取已打开窗口的选区、图层和内容，在确认后将修改写入可撤销的草稿。模型如何处理工具结果取决于 Codex 的设置。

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

1. 桌面端「插件与工具 → 复制应用 MCP 配置」，可导出供其他客户端使用的 JSON。命令为 `mcp --app --stdio`，没有工程路径。旧版固定目录配置须替换一次。支持本地 Pi 的客户端也可以在扩展列表添加「复制 Pi 扩展路径」得到的文件；应用的 Pi 终端启动时自动加载扩展。扩展直接调用本机应用，无须 MCP 服务或项目目录。Node 插件可 `import {studio} from 'vidbricks/plugin'`。
2. `studio_projects` 列出运行中的工程与在线窗口，`studio_layers` 传 `project`（工程 ID）和 `windowId` 读取实时图层、当前帧、选区、草稿及 `revision`。同一工程开了多个窗口必须明确选择。只有已打开、接入图层协议的编辑窗口能接收修改，关闭后重新打开即可复用同一配置。
3. `studio_preview` 和 `studio_apply` 使用相同参数，例如 `{"project":"工程ID","windowId":"窗口ID","revision":"读取到的版本","frame":12,"action":"inside","ids":["cards:a:disc"],"target":"cards:b"}`。也可将 action、ids、target 换成 `"operations":[{"op":"move","id":"scene:title","value":[20,0]}]`。预览返回计算结果，确认后应用到草稿；浏览器可撤销、保存。已过期的版本请重新读取。播放时请指定预览时的帧。
4. Node 插件接口为 `studio.projects()`、`studio.layers(query)`、`studio.preview(query)`、`studio.apply(query)`。CLI 为 `vidbricks app projects` 或 `vidbricks app layers -`、`app preview -`、`app apply -`，从标准输入读取 JSON。旧 `layers` 和指定目录的 MCP 是离线源码工具，不读取实时草稿。


## 外部 AI 与可选 Pi 可以同时使用

应用级 MCP 可连接运行中的编辑窗口。下方的工程级 MCP 需要单独指定工程目录。仅有 ChatGPT 官方客户端时，若不支持直接本机接入且要求无额外中转，请用工程文件或修改提议手动交换，不启用远程 MCP。Pi 的 Codex 授权不等同于官方 ChatGPT App 会话。VidBricks 不读取其他应用的登录状态。

外部工具可用 `video_layers` 获取前景优先列表，`video_edit_layers` 按 revision 暂存修改，再用 `video_proposal`、`video_apply`、`video_undo`。CLI 在工程根目录运行 `vidbricks layers list`，或把 JSON 传给 `vidbricks layers -` 的标准输入，例如 `{"revision":"上一步返回值","action":"inside","ids":["cards:a:disc"],"target":"cards:b"}`。不带 `--apply` 仅预览，写盘后重新读取 revision。也可以提供 `operations` 数组，如 `[{"op":"move","id":"scene:title","value":[20,0]}]`。操作基于已保存数据，切勿把未保存的浏览器画面当成磁盘状态。`vidbricks preview frame.png --frame=20` 和 `vidbricks render video.mp4` 仅在本机运行可信工程。

## VidBricks 可选 Pi 插件

本发行包通过 Pi 的模型接口支持 OpenAI API 模型，以及 Pi 提供的 ChatGPT / Codex 账号登录。运行：

```sh
vidbricks setup
```

在 Pi 输入 `/login`，选 OpenAI 的 API Key 或 OpenAI Codex 的账号登录方式，再用 `/model` 选择可用模型，按 `Ctrl+S` 保存默认。也可直接运行 `vidbricks setup --provider openai --api-key`，密钥通过终端的隐藏输入保存。对于账号登录，使用 setup 的交互菜单选择当前目录显示的 Codex 供应商。

在「插件与工具」中检查 Pi，在「AI 创作与改稿」中选择已授权的模型。未配置 Pi 时可继续手动编辑。生成命令可使用 `--model 供应商/模型ID` 指定。模型 ID、额度和供应商权限取决于实际账号，ChatGPT 订阅用量与 API 计费分别处理。本包不读取浏览器 Cookie、不代理账号凭据，也不保证第三方账号登录不会受到平台限制。

## 在 ChatGPT 内发起视频制作

使用随包 MCP Server。ChatGPT 自己负责分镜、编写 VidBricks 清单和 TSX 画面组件和调用工程工具，无需再给 MCP 配置另一个模型 Key。插件内置 AI 和 ChatGPT MCP 可对同一个工程工作，应用时会检查文件冲突。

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

用 video_guide 读取共用 Skill，根据用户的要求、SKU 和参考视频分层。video_task、video_assets、video_context 和 video_resources 可查询当前工程，video_frames 自选素材、合成、事件、区间或图层，video_audio 查混音。video_compute、video_append 和 video_patch 用于批量计算与增量创作。外置新任务用 video_begin 传用户原话、规格和素材路径。内外置制作共用 scene.json、drawings/、分层、条件控件和音轨。video_write 暂存，可用 chunk 分段。用 video_verify 验收，长任务传 background 为 true，再用 ticket 轮询。video_check({render:true}) 检查暂存稿的实际画面。展示 video_proposal，用户确认后 video_apply 写入工程。工具限绑定工程，禁止凭据、越界路径和 shell。执行新源码前审查改动。

本包提供可直接连接的 MCP Server，不含已通过 OpenAI 商店审核的公开插件。安装 npm 包不会自动把它登记到个人 ChatGPT 账号。

官方接入文档 https://developers.openai.com/apps-sdk/deploy/connect-chatgpt
