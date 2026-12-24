<p align="center">
  <img src="assets/vidbricks-icon.svg" alt="VidBricks 应用图标" width="160" height="160">
</p>

<h1 align="center">VidBricks</h1>

<p align="center"><strong>简体中文</strong> · <a href="README.en.md">English</a></p>

<p align="center"><strong>VidBricks 是一款支持 macOS 和 Windows 的开源 AI 视频编辑器。</strong></p>

<p align="center">用制作 Skill 让 AI Agent 把需求和素材做成分层工程。你可以在同一份工程里改文案、换素材、调关键帧，再交给 Agent 继续修改。手动编辑和本地导出无需 AI 账号。</p>

<p align="center">
  <a href="https://github.com/gobelieve0905/VidBricks/releases/latest"><img alt="最新版本" src="https://img.shields.io/github/v/release/gobelieve0905/VidBricks?display_name=tag&label=release"></a>
  <a href="https://github.com/gobelieve0905/VidBricks/stargazers"><img alt="GitHub stars" src="https://img.shields.io/github/stars/gobelieve0905/VidBricks?style=flat"></a>
  <a href="https://github.com/gobelieve0905/VidBricks/actions/workflows/release.yml"><img alt="发行包构建" src="https://img.shields.io/github/actions/workflow/status/gobelieve0905/VidBricks/release.yml?label=Release%20build"></a>
  <a href="https://github.com/gobelieve0905/VidBricks/releases/latest"><img alt="macOS Apple silicon" src="https://img.shields.io/badge/macOS-Apple%20silicon-111827"></a>
  <a href="https://github.com/gobelieve0905/VidBricks/releases/latest"><img alt="Windows x64" src="https://img.shields.io/badge/Windows-x64-0078D4"></a>
  <a href="#commercial"><img alt="AGPL-3.0 开源 · 商业授权" src="https://img.shields.io/badge/AGPL--3.0-Commercial%20License-805AD5"></a>
</p>

<p align="center">
  <a href="https://github.com/gobelieve0905/VidBricks/releases/latest"><strong>下载 VidBricks</strong></a> ·
  <a href="https://github.com/gobelieve0905/VidBricks/releases/latest"><strong>单独下载视频制作 Skill</strong></a> ·
  <a href="STUDIO-EDITING-V1.md">精细编辑协议</a> ·
  <a href="CHATGPT.md">AI 接入</a> ·
  <a href="docs/product-principles.md#inspiration">设计灵感与工程格式</a>
</p>

## 你可以用它做什么？

| 想做什么 | 从哪里开始 | 可以得到什么 |
|---|---|---|
| 用一句话和素材做出初稿 | 在 AI 客户端使用[独立制作 Skill](#独立安装视频制作-skill) | 可继续修改的分层工程，文案、物件和音轨能分别调整。配好渲染环境后，还可以让 AI 一起导出 MP4。 |
| 精修一个镜头 | 桌面 App | 选中标题改字、替换产品图、拖动关键帧调整入场节奏。预览后导出 PNG 或 MP4，全程无需 AI 账号。 |
| 尝试另一种创意 | 选择自己的 Agent 或交给原会话 | 让 Agent 编写画面组件，或只改选区并对比前后画面。想重做整个镜头，可以在副本里试。 |
| 一次交付多个版本 | App 内的版本与批量生产 | 两种开场 × 三种画幅 × 两种语言，生成 12 个组合，逐个预览后按需导出。 |

### 试着把这段需求交给 Skill

> 用我提供的咖啡杯照片和品牌 Logo 做一条 15 秒的 9:16 竖屏短片。最后 3 秒显示价格。价格、Logo 和新增的蒸汽动画各自独立，蒸汽要能单独调速。请交付可编辑工程和 MP4。

下次促销换价，直接在 App 里选中价格改数字，或把 Logo 移到新的位置。记得保留工程和原始素材，单独导入 MP4 只能编辑整段视频。

## 在 VidBricks 里编辑视频

选择「新建工程」从空白画布开始，或选择「打开工程」载入外部 AI 和 [制作 Skill](#独立安装视频制作-skill) 生成的 VidBricks 工程。手动编辑、预览、保存和导出不需要 AI 账号。

| 操作 | 做法 |
|---|---|
| 导入素材 | 图片、音频和视频先进入素材库。拖到画布、拖到时间轴或添加到播放头，已有图层也可以替换素材。成片作为一段媒体使用，想单改原文字或图形需保留分层工程。 |
| 增加内容 | 从库中添加文字或组件。在画布或图层树中选中对象。可为部分文字单独设置字号、字重或颜色。 |
| 调整图层 | 跨组移动、排序、隐藏、锁定或单独显示。组件可沿用共享默认值，也可独立覆盖。 |
| 调整节奏 | 拖动时间条或两端，修改位置、透明度关键帧与曲线。默认按对象分组，动作声随所属对象调整，跨镜配乐可独立。 |
| 交付 | 编辑器显示可撤销的草稿。保存后点「导出」生成 PNG 或 MP4。单条和批量交付都使用已保存的数据。 |

### 使用素材库、组件库与效果库

单击卡片查看引用，双击或按空格预览素材。按 ⌘ / Ctrl 多选，按 Shift 连选，右键可以整理文件夹、重命名和收藏。整理只修改工程目录信息，源文件位置保持不变。拖到同类型的可编辑图层可替换素材，按住 Alt 拖动可新增图层。选中原素材后可按本镜头或整个当前合成替换。

复制组件或组时会一并复制其中的图层和音效，副本中的音效跟随副本里的对应对象。

点击组件查看实例，点击实例定位，按需多选或全选。点击组件库标题栏的分离按钮可与素材库同时打开。可拖动标题栏浮动或选择左右停靠。左下角「···」可调整导航顺序和可见性。

右键「引用到 AI」或拖到创作输入框即可引用素材或组件。只想修改部分实例时，选中这些实例再点实例列表上方的「@ AI」。旧工程可按[资源描述规范](skills/vidbricks/references/resources.md)补充名称、标签、预览和绘制代码中的固定引用。

- **创建组件**。选中同级图层后右键创建，或点击组件库的「＋ 创建」。复制实例后用「编辑共享」同步所有或部分实例的属性，选中实例再点「解除关联」可独立编辑。
- **预览素材**。点击波形上的播放键试听。悬停视频可静音预览，连续编号的图片支持悬停播放与展开选帧。
- **工程存储**。普通导入会复用工程 Media 目录中格式和内容都相同的素材。需要单独命名、整理或编辑原件时，选择「导入独立副本」。桌面端新建和迁移的工程默认以压缩包保留离线命令行依赖，桌面编辑和导出无需解包。首次运行工程本地命令行时会校验并展开依赖，需要额外磁盘空间。旧工程保持原状。
- **跨工程复用**。右键组件或画布选区可导出 `.vbcomponent`。在「效果」中悬停预览，点击调整参数，右键导出 `.vbeffect`。点击「导入 / 导出」可勾选多个资源，分别导出或合并为 `.vbpack`。在工程的 `Exports/` 中找到文件，也可在完成窗口定位或复制文件。
- **接收资源**。把资源包拖进目标工程，核对内容后导入并保存工程。也可以选择「从其他工程导入」，读取对方保存过的工程目录。旧版资源通过「迁移旧资源」按需复制，旧数据保留。
- **提取效果**。选中图层，打开右侧「效果」。已有实例可以提取，关键帧可以转为相对动效，自绘算法可以选择自己的 Agent 提取并对照原选区预览。详见[离线资源交换与限制](docs/resources-v1.md)。
- **AI 整理**。选中素材后点击「AI 整理」，选择要使用的 Agent。超过 12 项时会分批分析。可选择是否发送缩略图与视频抽帧。音频使用振幅摘要、文件名和引用信息。核对命名、目录和标签后逐项应用，原文件名不变。

## 用 AI 创建工程或精修选区

点「Agent」[连接自己的 Agent](docs/native-agents.md)，或选择 Agent APP / Terminal 把要求和当前选区交给正在使用的原会话。已连接 VidBricks MCP 时，可点「复制 MCP 短指令」，直接在原会话试改，回到编辑器点「完成并取回」。只有主动设为首选才会保留默认连接。也可以从已连接应用 MCP 的客户端调用 `studio_selection` 取得当前点选，无需转述组件名。

在面板标题栏选择左侧栏、右侧栏或浮窗，也可直接拖动标题。选中图层后可以点击本地快捷修改，或点「AI 建议」请原生会话分析当前选区。点击快捷项只会填入可修改的要求，按 Enter 发送，Shift + Enter 换行。点标题栏的展开按钮可以加宽创作工作区。

- 输入 `@` 搜索图层、素材或镜头，从候选列表选择。可以同时引用多个图层和一个镜头，修改范围取交集。素材引用可用于相同类型的素材替换。
- 画布上切换「草稿」和「AI 预览」，可播放或拖动播放头比较。精修或重构后可继续输入“再快一点”，也可以撤回上一轮。续聊沿用原生客户端支持的会话。点「新会话」重新开始，已应用的内容保留。
- 手调直接进入草稿。只有提议要覆盖已记录的同一属性时，AI 面板才显示冲突并在应用时要求确认。需要严格保留某个属性时，选中图层后，在图层检查器里展开「AI 属性保护」。手调记录随保存写入工程的 `.vidbricks/conversation/manual.json`，仅匹配当前工程版本。旧工程中来源不明的修改不会自动认定为手调。

左侧会话列表按正在打开的工程分组，支持搜索工程和会话标题。窄面板可点文件夹图标展开。点击当前合成的会话可继续修改，其他工程或合成的消息仅供查看，不会带入当前模型上下文。右侧显示模型、推理强度和结果，点击本会话的历史要求可复用。工程本地保留最近 300 条展示记录。续改使用客户端自身的会话上下文，迁移后需要重新关联原会话或新建对话。面板打开时切换会话会保留输入、运行中的任务和预览。跨工程续改时，点「前往所属工程继续」在新标签页打开原工程。点「···」可以置顶、归档、重命名或删除会话。确认删除会清除该会话的消息与生成进度，保留工程、素材和恢复快照。

工程服务仍在运行时，刷新同一个标签页会自动接回正在执行的 AI 任务。断开超过 3 分钟后任务可能过期。

会话显示原生客户端提供的进展和需要你处理的权限请求。运行中可准备下一条消息，使用「排队发送」或停止本轮。能否在运行中追加消息取决于所选客户端。原生客户端的模型和工具使用可能产生费用。

- 直接输入要求。编辑器按措辞和选区判断制作视频、精修、重构或只提建议。点「＋」可上传文件、从素材库添加或附加当前帧。用 @ 引用图层、素材、镜头和组件。附加帧会随本次请求发给所选模型。输入「恢复快照」可查看历史快照。
- Agent 可自由绘制或按需使用素材，用户指定的必用原件会保留。生成整片时，在「＋」→「从素材库添加」中搜索并勾选必须使用的文件。自动选材仍可补充其他项目素材。输入框上方的必用标签可逐项移除。@ 引用用于提供参考。分别运动或需要单独替换的主体应有各自的图层或组，可在预览中检查。
- 应用前可以在底部切换最近八个预览版本，选定后直接输入下一条要求。点「应用到草稿」写入当前版本。版本按钮仅在本次预览期间保留。
- 可指定画布尺寸、帧率和时长，或由 Agent 在场景中设置。Agent 自行决定分镜、选帧和迭代方式。
- 在同一份工作稿上可以查看原稿和候选，读取素材、编辑 `scene.json`，也可以在 `drawings/` 编写多文件 React TSX、SVG 和 Canvas 组件。通过任务工具暂存后可以继续追改。
- 导入的混音保持整轨，生成的配乐声部、旁白和音效分别保留音轨。自绘控件逐项验证实际输出。若提示抽检未见变化，可移到生效帧重试。
- 编辑器提供编译、类型检查、画面和可编辑性检查。Agent 可以读取错误、修改代码并选择如何复查。采用后可撤销，保存时自绘组件会写入工程的 `src/ai-…/` 独立目录。复制工程时请保留整个 `src/`。
- 「精修草稿」适合小范围调整。例如选中第二个镜头的标题，要求“只把这行字改成月球背面，在第 48 帧向右移 12 像素，保留其他关键帧”。核对选区、内容差异和画面对比后再接受。草稿变化后需重新预览。
- 「重构画面」适合调整整段结构。选择要保留的内容，在副本上试做，检查通过后可采用到草稿。可在历史面板建立检查点、比较和预览恢复。采用后仍需保存。旧快照只含文档，完整版本包含可追踪的源码和素材。备份请包含隐藏目录，分享前检查历史和私人批注。
- 按 M 标记画面，已有意见可重新定位并补选对象。预览前核对标记时间、允许修改范围和发送内容。附帧默认关闭。光晕半径、蒸汽密度可选本地处理，输入 0–300%。
- 打开「创作历史」比较版本，恢复前先保护当前稿。排查同版本界面差异时，对照工程库「版本诊断」与编辑器帮助中的来源、指纹和补丁。详见[创作协议](docs/ai-creation-v1.md)。

## 从母版批量交付

在「版本与批量生产」中设定变量和创意版本。比如用同一价格变量制作两种开场，增加横版、方版和竖版，再添加中英两种语言。12 个组合可以分别预览和排除。

1. 在「多画幅」检查安全区和裁切焦点，单改某个尺寸的布局。
2. 在「多语言」检查译文、换行、配音和字幕。锁定品牌名，按语言替换图片或声音。
3. 保存后在「批量交付」筛选组合，检查文件名、缺素材和画面提示。大批量或长片采用抽样预检，遮挡提示按图层边界估算，交付前查看关键镜头。
4. 开始导出，按需暂停、继续或取消。修正失败项后可以单独重试。成片和清单保存在工程的 `exports` 下。

## 下载与安装

此文档描述当前源码。已发布版本请从 [最新 Release](https://github.com/gobelieve0905/VidBricks/releases/latest) 获取应用。每个版本都附带安装文件、更新说明及 SHA-256 校验值。

从 0.4.x 或更早版本升级时，macOS 请保存工程、退出旧版，手动安装 `VidBricks.app`，确认能打开工程后再移除旧应用。Windows 安装版沿用原安装目录，便携版请解压到新目录。升级后请重新导出使用旧应用路径的插件或 MCP 配置。当前源码的 npm 包、插件市场、插件和制作 Skill 统一使用 `vidbricks`。换用新标识时请重新安装插件，旧文件名的工程通过「打开工程」或新版 CLI 迁移到副本。macOS 的应用标识也已更新，首次切换请手动安装。

本工作区对应 0.6.0。以下为该版本的目标文件名，正式发布前请从[已发布版本](https://github.com/gobelieve0905/VidBricks/releases/latest)选择实际可用的安装包。

| 下载项 | 适用平台 | 安装方式 |
|---|---|---|
| [macOS 一键安装 DMG](https://github.com/gobelieve0905/VidBricks/releases/latest/download/VidBricks-0.6.0-mac-arm64.dmg) | macOS 13+，Apple 芯片 | 打开 DMG，将 App 拖入 Applications 后双击。免费 ad-hoc 签名不能消除 Gatekeeper 提示；首次启动请到“系统设置 → 隐私与安全性”选择“仍要打开”，或在 Finder 中按住 Control 点 App 并选择“打开”。 |
| [macOS 便携 ZIP](https://github.com/gobelieve0905/VidBricks/releases/latest/download/VidBricks-0.6.0-mac-arm64.zip) | macOS 13+，Apple 芯片 | 解压后打开 `VidBricks.app`。 |
| [Windows 安装版](https://github.com/gobelieve0905/VidBricks/releases/latest/download/VidBricks-0.6.0-win-x64-Setup.exe) | Windows 10/11 x64 | 双击安装程序，自动创建开始菜单和桌面快捷方式。再次运行新版安装包可覆盖升级，卸载入口位于系统应用列表。 |
| [Windows 便携版](https://github.com/gobelieve0905/VidBricks/releases/latest/download/VidBricks-0.6.0-win-x64-Portable.zip) | Windows 10/11 x64 | 完整解压后双击 `VidBricks.exe`，也可从 `VidBricks.cmd` 启动。 |
| [VidBricks 视频制作 Skill ZIP](https://github.com/gobelieve0905/VidBricks/releases/latest/download/VidBricks-Skill-v0.6.0.zip) | 支持 Agent Skills 的 AI 客户端 | 解压后导入整个 `skills/vidbricks/` 目录，保留 assets 和 references。 |
| [单文件 SKILL.md](https://github.com/gobelieve0905/VidBricks/releases/latest/download/VidBricks-Skill-v0.6.0.md) | 已有协议上下文的客户端 | 下载后按客户端的 Skill 安装方式添加。 |
| [SHA-256 校验和](https://github.com/gobelieve0905/VidBricks/releases/latest/download/SHA256SUMS.txt) | 所有下载包 | 下载后按文件名核对 SHA-256。 |
| [npm CLI 包](https://github.com/gobelieve0905/VidBricks/releases/latest) | Node.js 22.19+ | 下载后用 npm 安装。 |

应用首页的「自动更新」默认关闭。启用后会定期检查 GitHub 正式版本，核对下载包 SHA-256，在没有运行中的工程时安装。手动更新时，macOS 在 Applications 中替换 App，Windows 退出工程库后运行新版安装包。两端都保留设置和工程目录。

包含[编辑器、Node 和 AI 热更新框架](docs/hotfix.md)的版本还会在没有新版安装包时检查签名补丁。手动检查会处理签名撤回，暂存符合灰度条件的候选补丁。安装后，新任务使用更新后的业务逻辑，界面变更在保存并空闲时自动刷新。用 `vidbricks hotfix status` 查看版本，`vidbricks hotfix diagnose` 诊断更新，`vidbricks hotfix rollback` 回退一版。此前发布的安装包需先完整升级一次。

Windows 从含旧引擎的安装版升级时，会把旧应用文件移到安装目录旁的 `.legacy-日期-时间` 备份目录。文件被其他程序占用时会尝试还原并停止升级。请使用独立安装目录，便携版每次解压到新文件夹。需要使用命令行时，在工程目录运行应用目录内的 `studio-agent.cmd check --layers` 即可使用随包的 Node.js。

## 快速开始

### 桌面版

1. 在工程库选择「简体中文」或「English」。新开的 VidBricks 跟随桌面语言，编辑器顶部也可单独切换。切换前先保存草稿。
2. 选择一个可信工程，编辑器会在默认浏览器中打开。拖动标题、修改文字、播放预览。可将属性面板放在左侧、右侧或设为浮窗。
3. 在「插件与工具」选择「准备离线渲染」。首次下载和校验独立工具约需 macOS 106 MB、Windows 249 MB。此后可离线抽帧和导出。普通编辑无需准备这些工具。
4. 保存工程，再点「导出」。导出不会覆盖已有文件。桌面版提供内置运行环境。独立 CLI 需要安装 npm 依赖，macOS 从源码运行 MP4 导出还需要 Swift 编译器。

两端使用 [Chrome for Testing](https://github.com/GoogleChromeLabs/chrome-for-testing) 的独立渲染程序。macOS 使用系统 AVFoundation，Windows x64 另从 [Gyan 的 FFmpeg 9.1 发布页](https://github.com/GyanD/codexffmpeg/releases/tag/9.1) 获取 ffmpeg 和 ffprobe。工具单独保存在用户缓存中，保留原始许可和说明，Windows 需要系统自带的 `tar.exe`。

**离线准备**　提前保存对应平台的原始 ZIP，无需解压。macOS 使用 [arm64 渲染程序](https://storage.googleapis.com/chrome-for-testing-public/159.0.8154.6/mac-arm64/chrome-headless-shell-mac-arm64.zip)，执行 `vidbricks prepare --archive chrome-headless-shell-mac-arm64.zip`。Windows 使用 [x64 渲染程序](https://storage.googleapis.com/chrome-for-testing-public/159.0.8154.6/win64/chrome-headless-shell-win64.zip) 和 [FFmpeg essentials](https://github.com/GyanD/codexffmpeg/releases/download/9.1/ffmpeg-9.1-essentials_build.zip)，在「插件与工具」选择「导入离线包」，也可在两个文件所在目录执行以下命令。

```powershell
vidbricks prepare --archive chrome-headless-shell-win64.zip --encoder-archive ffmpeg-9.1-essentials_build.zip
```

### 从需求生成视频工程

使用制作 Skill 时，当前客户端可以直接在样板上创作。单独使用生成命令需要 Node.js 22.19+、npm 和用户选择的客户端。先查看可用连接，把下方的 `your-agent-id` 替换为实际标识。手动编辑无需连接。

```sh
npm install -g ./vidbricks-0.6.0.tgz
vidbricks prepare
vidbricks agents list
vidbricks agents use your-agent-id
vidbricks generate ./my-video \
  --prompt "制作一条 1920×1080、5 秒的咖啡店开业短片，标题、背景和道具都要能单独编辑。"

cd my-video
npm run check
npm run render
npm run studio
```

用当前仓库的 CLI 可直接在需求里描述分层，也可以传入可选参数。下面的例子让第二镜头的背景和装饰合为一层，杯子单独细拆，其他镜头沿用 L1。

```sh
node bin.mjs generate ./coffee \
  --prompt "做一条 5 秒咖啡店短片，第一镜头展示店名，第二镜头展示冒着蒸汽的杯子。" \
  --layer-level L1 --layer-override "第二镜头=L0" --layer-override "第二镜头/杯子=L3"
```

`--layer-override` 可重复，路径从外到内用 `/` 隔开。同一范围只传一次。参数与 `--prompt` 或 `--brief` 均可配合使用，同范围的等级以参数为准。CLI 校验参数并把偏好交给模型，`check --layers` 检查工程结构，具体拆分效果仍需在 VidBricks 核对。

### 素材、分组与编辑验收

可以直接说“所有文字放一组，第二镜的商品和光晕一起移动，价格单独改”。分组可以按镜头或对象混用，分层等级独立设置。完整 Skill 按需读取[素材理解](skills/vidbricks/references/assets.md)、[分组](skills/vidbricks/references/grouping.md)和[可编辑性验收](skills/vidbricks/references/editability.md)。

```sh
vidbricks generate ./coffee --asset ./cup.png --asset ./logo.png --group-by object \
  --prompt "1080×1920，时长 15 秒。咖啡杯与蒸汽跟随移动，蒸汽可调速，价格可编辑，Logo 不动"
cd coffee
vidbricks assets
npm run check -- --edits
```

重复 `--asset` 会将副本导入工程。CLI 将相对路径和可用元数据交给模型，图片内容、声音与视频帧需由能查看原件的客户端分析。`--group-by` 接受 `type`（按类别）、`object`（默认，按对象）、`auto`（按编辑意图）。具体分组由模型结合局部要求生成。工程根目录可放 `vidbricks-checks.json`，用 `check --edits` 或 `video_check` 独立模拟每条要求，不改写已保存的草稿。视觉和听感需另外核对。

也可以从样板创建工程。

```sh
vidbricks init ./my-video
cd my-video
npm ci --ignore-scripts
npm run studio
```

### 导入旧工程

桌面版按工程协议判断兼容性。常规升级保持已有原生工程可直接打开，工程内的 CLI 和 Skill 无需随 App 同步升级。保留两份工程 JSON、完整源码和素材目录。旧文件名或旧引擎需要转换时只创建独立副本。不要手改版本号。发布前在 macOS 和 Windows 上用历次发布的样板回归导入、精修、保存和重开，并检查当版 Skill ZIP 中的工程。

在桌面版选择工程目录。新版使用 `vidbricks-project.json` 和 `vidbricks-refine.json`，旧版配对文件会自动识别。扫描支持的分层旧工程后，在原目录外选择一个不存在的目录，转换并打开副本。CLI 在旧工程目录用独立安装的新版命令执行同一流程。

```sh
vidbricks scan
vidbricks migrate ../video-copy
cd ../video-copy
npm ci --ignore-scripts
npm run check
npm run studio
```

转换保留原件，在副本内生成 `migration-report.json`。无法识别的自绘入口、运行时依赖或缺失素材按报告处理。其他视频框架的工程需先核对可转换范围。使用其他平台生成的单个 MP4 时，直接导入素材库即可。详见[图层接口](LAYERS-V1.md)。

已迁移的工程如需启用动画时钟，可运行 `vidbricks migrate-animation ../timed-copy --stretch cards:a`，将 `cards:a` 换成要等比变速的图层 ID，或省略 `--stretch` 保留原速。副本保留绘制源码、素材库和精修数据，使用当前版本的安装包和锁文件。进入副本后按上例安装和检查。

### 导出指定合成

在已安装 CLI 的工程根目录运行以下命令，将 `Intro` 换成工程中的合成 ID。每次调用导出一个视频。

```sh
vidbricks render --composition Intro Intro.mp4
```

可加 `--fps 24` 指定导出帧率（1–120，最多三位小数），省略时沿用工程帧率。编辑器中可先在「版本历史」保存命名版本，继续改稿后保存另一版，再从「导出 → 多个历史版本」勾选各版，分别生成 MP4。

## Codex 插件

安装 VidBricks 桌面应用，并确保 Codex 可以运行 Node.js 22.19+ 的 `node`。插件自带编辑 Skill 和本地 MCP 配置，适用于所有已打开的工程。以下两种安装方式任选一种。

1. **GitHub 插件市场**。在 Codex 中添加市场来源 `gobelieve0905/VidBricks`，再安装 VidBricks。VidBricks 的「复制 GitHub 市场地址」可复制仓库链接。
2. **插件 ZIP**。从 [GitHub Releases](https://github.com/gobelieve0905/VidBricks/releases) 下载 `VidBricks-Codex.zip`，或在「插件与工具」中导出。将 ZIP 解压到固定目录，保留隐藏文件，在 Codex 添加这个本地市场并安装插件。

详见[两种方式的安装命令及验证方法](plugins/vidbricks/README.md)。如果只需 MCP，可在 VidBricks 复制 Codex MCP 配置，使用应用内置的 Node，无需另装插件。

在已打开的工程上按以下流程操作。

1. 读取 `studio_projects`，由用户指定工程和在线窗口。
2. 用 `studio_layers` 查看当前帧、选区、草稿 revision 和图层状态。
3. 用 `studio_preview` 预览精确修改；向用户说明影响范围。
4. 用户确认后调用 `studio_apply`；回到 VidBricks 撤销、重做或保存。

CLI、MCP、客户端扩展和 Node 插件共用图层操作与冲突保护。普通 ChatGPT 云端会话不能直接调用本机 stdio；VidBricks 不读取其他 App 的 Cookie，也不提供远程模型代理。参阅 [ChatGPT 与 MCP 接入说明](CHATGPT.md)。

## 独立安装视频制作 Skill

解压 ZIP 后，把整个 `skills/vidbricks/` 导入支持 Agent Skills 的客户端。随附的 `assets/project/` 含可复制的新工程、锁文件和本地插件包。首次渲染仍需 Node.js、npm 和工程依赖。单文件版适用于已有工程或 CLI 的环境。

直接说“全片 L1，第二镜头的杯子 L3，背景 L0”即可。也可以只说“杯身和杯盖要能分开移动，背景合在一起”。等级控制可编辑范围，各档沿用相同画质要求。

| 等级 | 可单独编辑的内容 |
| --- | --- |
| L0 极速成片 | 整体场景，保留用户明确要求单改的对象 |
| L1 轻量分层（默认） | 背景、主体、关键文案和独立音轨 |
| L2 标准分层 | 各物件、文字块、特效组和出入场节奏 |
| L3 精细分层 | 嵌套部件及其独立变换、替换、调时和复制 |

镜头、组、对象都可以局部升降级，越具体的设置越优先。没有单独指定的内容继承上级设置。改稿保留已有图层 ID 和精修值，降级不会自动合并原有图层。

默认把主体、特效、音效和 BGM 放在同一对象组，音轨仍可分别调整。例如移动商品的时间条，入场声与商品配乐会一起移动。同一首配乐跨镜头按源偏移连续播放。可以明确要求“全片配乐独立”。用“复制完整动画”带上关联声音，或在音频面板单独调整音量与延迟。详见[音效绑定示例](LAYERS-V1.md#操作与-ui-音效)。

生成命令按需读取图层、变换、时间和内容协议。内置 Stage 处理 VidBricks 选择、图层变换、草稿和导出。常规制作只需改工程清单和 `src/art.tsx`。

- [下载完整 Skill ZIP](https://github.com/gobelieve0905/VidBricks/releases/latest)
- [只下载 SKILL.md](https://github.com/gobelieve0905/VidBricks/releases/latest)

Skill 源码在 [`skills/vidbricks/`](skills/vidbricks/)，可通过 [`node scripts/package-skill.mjs`](scripts/package-skill.mjs) 单独重新打包。

## 轨道时长与动画

源码版新工程在图层属性中选择时间模式。标题、横幅适合“自适应停留”。例如出点由 62 延长到 177，11 帧的退场从第 51 帧改到第 166 帧。把音效同步设为“退场开始”，声音随退场移动。绑定的 BGM 跟随主体时段。详见[动画与音效同步](LAYERS-V1.md#动画与音效同步)。

旧工程先按[导入流程](#导入旧工程)扫描并另存副本。本机后台默认使用 127.0.0.1 的 43823 端口。工程库识别到旧版后台时，可选择保留并切换端口、停止旧版或取消。停止会断开旧编辑器，请先保存工程。旧版若拒绝停止，请先在旧版取消任务或等待完成。两个版本共用数据目录时，不能同时运行。若其他程序占用端口，新版会自动使用空闲端口。可信工程可运行 `npm run check -- --edits` 模拟时间轴操作，用 `npm run check -- --frames` 抽查持续可见的图层。原生会话可按需复查透明画面，决定是否继续试改。

## 文档索引

| 文档 | 内容 |
|---|---|
| [内外 Agent 能力对齐与可迁移协议](docs/agent-parity-v1.md) | 内置 Agent、原生 Agent、CLI、窗口和工程 MCP 的统一能力、工作区、选区、迁移与验收门禁 |
| [VidBricks 精细编辑协议](STUDIO-EDITING-V1.md) | AI 客户端的图层操作、关键帧、共享属性与预览流程 |
| [图层接口 v1](LAYERS-V1.md) | 工程清单、实例图层、层级与渲染运行时 |
| [内容接口 v1](CONTENT-V1.md) | 文案、颜色与素材替换 |
| [位置接口 v1](POSITION-V1.md) | 自绘对象的基础位置编辑 |
| [变换接口 v2](TRANSFORM-V2.md) | 组、子层与等比缩放 |
| [时间接口 v1](TIMING-V1.md) | 离散时间事件与音画联动 |
| [起步样板](starter/README.md) | 可运行的分层 VidBricks 工程 |
| [视频工程制作 Skill](skills/vidbricks/SKILL.md) | 生成与验收视频代码工程 |
| [客户端与 MCP 配置](CHATGPT.md) | 原生客户端、CLI 与 MCP 连接方法 |

## 开发

需要 Node.js 22.19+。用以下命令运行测试并打包 npm 发行包。

```sh
npm ci
npm test
npm pack
```

桌面构建使用 Node.js 24.22.1，两个系统共用[图标源文件](assets/vidbricks-icon.svg)。构建前可将 `VIDBRICKS_OUTPUT` 指向空目录，默认输出到 `releases`。

- 在 Apple 芯片 Mac 上运行 `macos/package-release.sh` 生成 DMG 和便携 ZIP。
- 在 Windows x64 上使用系统 `tar.exe`、.NET Framework 4.8 编译器与 [Inno Setup 6.7.4](https://github.com/jrsoftware/issrc/releases/tag/is-6_7_4)。将 `VIDBRICKS_ISCC` 设为该版本的 `ISCC.exe` 完整路径，或将其目录加入 PATH，再在 PowerShell 中运行 `.\windows\build.ps1`。脚本核对编译器、Node.js 发行包、依赖和声明后生成安装程序、便携 ZIP 和 CLI 包。

发布工作流按版本标签构建两端并生成 SHA-256 清单。Windows 检查覆盖工程库、迁移副本、浏览器输入、安装与便携文件逐项比对、插件和快捷方式。系统拖放和显示缩放的最终效果取决于设备。macOS 包为本机签名，尚未公证。Windows 安装包未使用 Authenticode 签名。

## 贡献与支持

- [参与贡献](CONTRIBUTING.md)
- [报告问题](https://github.com/gobelieve0905/VidBricks/issues/new?template=bug_report.yml)
- [提出功能建议](https://github.com/gobelieve0905/VidBricks/issues/new?template=feature_request.yml)
- [提交其他反馈](https://github.com/gobelieve0905/VidBricks/issues/new?template=other.yml)
- [安全政策](.github/SECURITY.md) · [私下报告安全问题](https://github.com/gobelieve0905/VidBricks/security/advisories/new)

## 隐私

VidBricks 不读取其他客户端的 Cookie、会话或登录凭据，也不提供模型代理。AI 使用对应客户端自己的账号和模型。工程、草稿及本地会话存放于用户选择的目录或本机应用数据目录。请勿提交账号配置、密钥、私人视频工程、QA 数据或本地构建包。

<a id="commercial"></a>

## 许可证

本项目以 AGPL-3.0 开源。如需在企业环境中闭源使用或获取商业支持，请联系作者获取商业授权。

遵守 AGPL-3.0 条款的企业及商业使用亦可免费进行。第三方内容遵循各自的许可证。

[查看完整许可协议](LICENSE) · [联系维护者洽谈商业授权](https://github.com/gobelieve0905)
