# 受限环境文件通道

当系统禁止 `127.0.0.1` 回环监听时，VidBricks 会为编辑器和 MCP 提供私有文件通道。通道目录权限为 700，请勿公开连接 JSON 或其中的 token。

## MCP

启动文件通道服务

```sh
vidbricks mcp /absolute/project --file
```

服务会在状态目录写入连接信息。Node 客户端可使用包导出的 `FileMcpClientTransport`

```js
import fs from 'node:fs';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {FileMcpClientTransport} from 'vidbricks/mcp-file';

const info = JSON.parse(fs.readFileSync('/path/to/mcp-connection.json', 'utf8'));
const client = new Client({name: 'local-client', version: '1.0.0'});
await client.connect(new FileMcpClientTransport(info));
```

未指定 `--file` 时，HTTP MCP 绑定失败也会自动切换到该通道。

## 编辑器请求

`startEditor()` 在回环监听失败时返回 `transport: 'file-bearer'`、`directory` 和 `token`。Node 调用方可使用 `requestFileHttp`

```js
import {requestFileHttp} from 'vidbricks/file-http';

const response = await requestFileHttp(editor, {method: 'GET', url: '/job'});
const job = JSON.parse(await response.text());
```

桌面启动器会在回环监听失败时切换到文件通道。macOS 使用内置 WKWebView 的 `vidbricks://` 私有协议，Windows 使用随应用打包的 WebView2 WinForms 宿主，通过 `chrome.webview` 消息通道转发请求，不打开外部 Chrome 或 Edge，也不要求用户选择 bridge 目录。安装包包含 `Microsoft.Web.WebView2.WinForms.dll`、`Microsoft.Web.WebView2.Core.dll` 和 x64 `WebView2Loader.dll`。系统仍需安装 Evergreen WebView2 Runtime。运行时缺少该组件时，VidBricks 会显示错误并停止打开编辑器。

CLI 和本地 Node 客户端可使用 `vidbricks studio --file` 及上述请求接口。文件通道的连接目录和令牌只用于本机进程间通信，不要复制到其他设备或公开发布。

## Windows WebView2 验收

Windows CI 构建会使用打包的 WebView2 组件打开一个临时工程，等待编辑器完成文件通道请求后退出。Windows 本机构建可设置 `VIDBRICKS_WEBVIEW2_SMOKE=1` 运行同一项验收。测试同时核对缺少 WebView2 Runtime 时的 Evergreen Runtime 错误提示。
