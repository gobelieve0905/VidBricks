# 在 ChatGPT 和 Studio 内使用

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
