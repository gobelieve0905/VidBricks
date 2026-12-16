# Remotion Studio Agent

桌面端直接拖入工程文件夹、package.json 或 remotion-agent-project.json。新建标准样板使用随包的 Remotion 4.0.549，无需本机安装 Node 或从 npm 下载。已有工程使用其声明的依赖；缺少依赖时需用户确认安装。首次渲染如无浏览器需下载渲染器或指定 --browser-executable。图层树最上方是前景，拖至行边缘调整顺序、组的中央成为子层；右键可置顶、置底、移出组。跨组默认保持当前帧的画面位置、缩放和源帧。可选择继承父组时间。新父组仍会裁剪子层。

通过「插件与工具」检测系统 Pi、管理可选插件、添加 ChatGPT 桌面端 Codex 插件、导出 Claude Desktop 扩展或复制应用 MCP 配置。配置顺序：明确指定的 Pi → 兼容系统 Pi → 已启用插件。未检测到 Pi 不会安装它。账号由用户在 Pi 终端使用 /login、/model、/logout 管理。配置列表不代表模型在线或有额度。外部工具无需 Pi，详见 [接入说明](CHATGPT.md)。以下 npm 说明面向命令行用户，仅 AI 生成需要 Pi。


输入视频需求即可生成 Remotion 工程。在 Studio 中可以选中图层、精修画面和时间、保存后导出 MP4。发行包含 Studio 插件、生成命令、制作 Skill、接口文档和起步样板。Pi 是可选插件。编辑器、图层、MCP 和渲染可独立使用。

## 桌面版与中文界面

Mac（Apple 芯片）用户解压桌面版后，双击「Remotion Studio Agent」，点「打开工程」选择含 `package.json` 的文件夹，或点「新建工程」。确认工程来源可信后，应用会在系统默认浏览器中启动 Studio。首次安装依赖可能需要联网。桌面版使用本机临时签名，尚未经过 Apple 公证。

0.3.0 起，接入 [图层接口 v1](LAYERS-V1.md) 的工程默认使用「图层与时间轴」：点画布定位实例，按名称搜索，双击组进入预合成。隐藏影响导出，Solo 仅影响当前预览；锁定不影响渲染。支持同一合成内复制/粘贴、独立副本、编组、排序、移动、裁剪和关键帧。曲线支持保持、线性、缓入缓出和自定义贝塞尔。选「Remotion 原生」返回原生时间轴。编辑区内 `⌘/Ctrl+C/V/D/G/Z/S` 对应复制、粘贴、副本、编组、撤销、保存。程序化动画关联与开放属性由工程声明。

0.1.15 起，从 Agent 启动的 Studio 默认显示简体中文。已适配 Remotion 4.0.549 的主菜单、侧栏、播放和时间轴操作、设置与渲染窗口。翻译在 Studio 打包时仅应用于 `@remotion/studio` 的界面文字，不改写原工程、视频内容、文件名、属性键或导出结果。技术标识、外部错误和其他版本新增文案可能仍显示英文。旧版已启动的页面不会自动更新；保存草稿、退出旧应用，使用新版重新打开工程即可。

## 安装并生成视频

需要 Node.js 22.19 或更高版本、npm 和一个可用的 Pi 模型账号或 API Key。首次安装依赖需要 npm 仓库可访问。运行 `setup` 后，按供应商要求登录，并用 `/model` 选择模型。已有 Pi 配置可直接使用，CC Switch 也是可选的配置入口。

```sh
npm install -g /path/to/remotion-studio-agent-0.3.2.tgz
remotion-studio-agent setup
remotion-studio-agent generate ./my-video --prompt "做一条 5 秒的咖啡店开业动态海报，背景、吧台、咖啡杯和文字分层。"
cd my-video
npm run check
npm run studio
npm run render
```

生成器不设置视频时长、镜头数、帧率、分辨率或视频类型上限。AI 逐文件制作完整 Remotion 工程，可以按需求使用 React、SVG、Canvas、WebGL、3D、图片、已有视频和音轨。`--brief brief.txt` 可读取完整需求，`--model 供应商/模型` 可指定模型。长工程按场景拆分，模型上下文、可用素材、外部依赖和渲染机器资源仍会影响完成度。当前生成工具只写工程文本，可引用用户提供的素材或外部生成素材；它不内置影像模型、配音或素材下载服务。

生成命令写入源码后保留工程与生成报告，并以 `npm install --ignore-scripts` 安装依赖、生成锁文件。AI 可以添加依赖和项目脚本，请在启动或导出前检查 `package.json`。需要 lifecycle scripts 的依赖可在审核后自行启用。每镜头对象清单写在 `EDITING.md`，图层与时间事件位于 `remotion-agent-project.json`，手动精修保存在 `remotion-agent-refine.json`，合成入口和导出命令以工程清单和 npm scripts 为准。生成中断时已经写入的源码保留，可在 Pi 或 ChatGPT MCP 中继续。

迁移时复制完整项目源码、自带素材、工程清单和精修 JSON、`package.json`、`package-lock.json` 和 `vendor/`，在目标目录执行 `npm ci`、`npm run check`、`npm run studio`。精修和本地导出可复用已有工程，无需再请求模型。导出使用 Remotion 的 Chrome 渲染器，也可在 `npm run render -- --browser-executable=...` 指定本机 Chrome。

## 制作 Skill 与已有工程

- `remotion-studio-agent setup` 可在 Pi 中加载随包的[制作 Skill](skills/remotion-studio-refinement/SKILL.md)。如要在已独立安装的 Pi 会话中使用，可通过 `pi install` 指向全局 npm 安装目录中的 `remotion-studio-agent` 包。用 `npm root -g` 查该目录。随后可用 `/skill:remotion-studio-refinement` 显式加载。
- `remotion-studio-agent init ./my-video` 可从起步样板新建工程，之后执行 `npm install`。生成命令与样板都会将插件发行包随项目放入 `vendor/`。
- 已有 Remotion 工程可执行 `npm install -D /path/to/remotion-studio-agent-0.3.2.tgz`，再使用 `npx remotion-studio-agent studio src/index.ts`（替换为实际入口）。已有的 `--public-dir`、`--props` 和 `--config` 等参数可继续传入。`--pi /path/to/pi` 或 `REMOTION_AGENT_PI` 可指定已有 Pi。使用 `--no-open` 时，请打开终端打印的完整 `Remotion Agent Studio` 链接完成绑定。
- 项目特有的时间规则可通过时间接口 v1 声明。旧项目的保存数据仍能由通用接口读取。

## ChatGPT 接入

Studio 内置 AI 可使用 Pi 已授权的 OpenAI 或 Codex 模型。另附 `remotion-studio-agent mcp <工程目录>`，允许 ChatGPT 通过 MCP 直接读取制作规范、逐文件生成、暂存、应用和撤销工程源码。支持 Streamable HTTP 与 stdio，ChatGPT 云端接入需要私有 HTTPS 地址或 Secure MCP Tunnel。完整步骤和账号授权说明见 [CHATGPT.md](CHATGPT.md)。安装包不会自动在 ChatGPT 账号里登记插件。

## 日常操作

1. 打开 Studio 右下角的「Pi Agent」。在预览或时间轴选中图层，确认面板里的合成、对象和帧数。
2. 输入修改要求并发送。回复、工具进度和任务状态显示在会话中。可以在其他 Studio 窗口提交任务，或从「任务」停止任意一项。
3. 用「查看改动」检查候选源码，在原项目点击「应用到项目」后查看 Studio 画面。「撤销这次修改」可还原该次应用。如果相关文件已被改动，应用和撤销会提示冲突。
4. 在「历史」查看当前项目或切换到另一个项目，搜索并打开会话。点击「打开原项目继续」可以在原项目继续。浏览历史会话无需请求模型。

每个项目按实际目录识别，同目录的多个窗口共用队列。不同项目最多并行运行两项，可用 `REMOTION_AGENT_CONCURRENCY` 调整。关闭 Studio 标签页后，本地后台继续处理已提交的任务。后台意外退出时，运行中的任务在下次启动后标记为中断，可从历史中重新提交。

在「精修」选中已接入[内容接口 v1](CONTENT-V1.md) 的对象。输入标题后点「预览文案」，颜色可以选取或输入 `#RRGGBB`。素材下拉框列出工程登记的备选文件。点「恢复默认」可单独还原一项。旧工程需要补充内容字段及渲染读取逻辑。

「AI 精修提议」通过 Pi 将当前合成的对象清单、已开放字段的当前值、素材选项、位置、时间和你的要求发送给所选模型。可先在「对话」显式选模型，否则使用 Pi 默认配置。可试「把标题改成今日开幕，改成黄色，再向右移 20 像素」。点「预览提议」与「查看原草稿」切换，点「丢弃提议」回到原稿。点「接受到草稿」后整批修改记一步，再点「保存精修」写盘。请先将输入中的文案预览到草稿再提交 AI 要求。

在画布选中可精修对象，或操作「精修」面板后，按 `Ctrl+Z`（macOS 也可用 `⌘Z`）撤销草稿，按 `Ctrl+Shift+Z`、`Ctrl+Y` 或 `⌘⇧Z` 重做。输入框和原生时间线保留自己的快捷键。一次拖拽、一次缩放或一次时间事件调整各记一步，保存后从新草稿历史开始。已应用的 Pi 改动使用对应任务的「撤销这次修改」。

## 接入通用拖拽

需要组与子项选择及等比缩放时，使用[位置与等比缩放接口 v2](TRANSFORM-V2.md)。仅需拖动的工程可保持 v1。 随包附带的[起步样板](starter/README.md)演示背景、场景结构、组、子项和时间事件。

仅需实例平移时使用[位置接口 v1](POSITION-V1.md)。需要逐帧编辑项目事件时，使用[时间事件接口 v1](TIMING-V1.md)，由工程声明画面和声音的联动。`npx remotion-studio-agent check` 可检查工程清单和精修数据。

新工程优先使用图层接口 v1，并用 `remotion-studio-agent check --layers` 做交付检查。原生 `Interactive` 仍可用于旧工程或作为独立补充；不要同时用两套接口写入同一属性。Canvas、SVG 或其他自绘实例也能复用插件拖拽：

1. 工程在合成预览内提供 `data-remotion-agent-refine`（JSON，包含合成 `width`、`height`）。可拖对象提供普通 `data-studio-agent-target` 命中标记，再用 `positionTarget(id)` 标明可编辑位置。ID 在工程的精修文件中必须唯一；多合成工程用合成前缀区分。仅可选对象不加位置标记。
2. 使用 `remotion-studio-agent/position` 的 `positionOffset` 或 `translatePoint`，把同一偏移应用到实际绘制和命中位置。单位是合成像素；自绘对象使用其他局部坐标时，由项目做坐标转换。组和子项跟随关系也由项目控制。
3. 渲染以工程根目录 `remotion-agent-refine.json` 的 `{"positions":{},"landings":{}}` 为准。仅 Studio 预览监听 `remotion-agent:refine` 并读取 `window.__remotionAgentRefinement` 作为草稿。插件负责拖拽、数值编辑、撤销和冲突检查；标记本身不应只是移动选中框。

## 迁移与维护

- 插件随目标项目的启动命令加载，复用该项目的 Studio 和配置。新项目可直接使用普通 Studio 图层。自定义 Canvas 对象可通过 `data-studio-agent-target` 提供描述，字段为 `id`、`name`、`component`、`source` 和可选 `instance`。选择适配集中在 `src/selection.mjs`。Native 选择不可用时，可在要求里直接填写目标。
- 项目索引、会话和候选修改保存在 `~/.remotion-studio-agent`。`REMOTION_AGENT_HOME` 可覆盖数据目录。所有并行项目应使用同一个数据目录和后台端口。迁移整个数据目录能保留历史。项目移到新路径后会按新工程登记，旧历史仍可查阅。
- 结构化提议支持位置、组缩放、事件帧和内容字段。预览作用于 Studio 画布。对话中的源码候选仍需单独应用和撤销。
- 扩展使用 Remotion 的打包配置和 WebMCP 选中适配，目前的面板在 Studio 页面内浮动展示。升级 Remotion 后请先检查面板与时间轴选中。停止本地后台可执行 `npx remotion-studio-agent stop`，再重启 Studio 重新连接。

```sh
npm test   # 用本机 Pi 和临时本地模型服务验证，不使用个人供应商
npm pack
```

Windows x64：在 Windows 上使用 Node 22.19+、npm 和 PowerShell 运行 `windows/build.ps1`，解压生成的 ZIP 后打开 `Studio.cmd`。PowerShell 脚本需符合本机执行策略。使用 `studio-agent.cmd` 调用 CLI。发布前在 Windows 复测中文路径、拖入、终端、安装和导出。
