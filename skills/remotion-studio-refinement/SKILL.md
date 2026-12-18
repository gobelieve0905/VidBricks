---
name: remotion-studio-refinement
description: 根据需求或素材制作、修改和导出 VidBricks 视频，保留可在 VidBricks 精修的工程。支持快速出片、局部改稿和 L0–L3 分层。
---

# 快速制作 VidBricks 视频

个人非商业使用免费，组织或商业用途需事先取得付费授权。详见 [VidBricks 双授权许可协议 v1.0](https://github.com/gobelieve0905/VidBricks/blob/HEAD/LICENSE)。

按指定素材、时长、画幅、风格和节奏直接制作。仅缺关键素材或方向不明时追问，省去未要求的分镜清单和方案复述。

## 选择分层等级

接受等级或自然语言。默认 L1，用户想选时简列四档。分层只控制编辑粒度，保持画质和动画要求。

- L0 极速成片。整段用一个场景组件，保留至少一个稳定可缩放的画面层。
- L1 轻量分层。分开背景、主体、关键文案和独立音轨，纹理阴影随主体。
- L2 标准分层。物件、文字块、特效组和音轨分别控制出入场和节奏。
- L3 精细分层。嵌套部件可独立移动、替换、调时和复制。粒子仍按组绘制。

局部可升降级，按对象、所属组、镜头、全片依次取最近设置。“全片 L1，第二镜头 L0，其中杯子 L3”只细拆第二镜头的杯子。明确要单改的对象始终独立，例如蒸汽要能单独调速，就给它独立 ID 和速度参数。合成素材先核实能否分离。

## 可编辑动画

新合成保留 `animationVersion:1`。默认用 `timeMode:"adaptive"`，以 `animation:{"enter":{"type":"fadeIn","duration":8},"exit":{"type":"scaleOut","duration":11}}` 声明整层入退场，运行时自动应用。不在组件里重复缩放、淡出或根据原始 to 隐藏。可改为 scaleIn、fadeOut。完整动作选 stretch，周期动作选 loop，定格选 hold，源视频选 source，自定义绘制选 custom。持续展示的标题、横幅标记 `verifyVisible:true`。有意留白的粒子层用 false。

画面读取映射后的 `time`，自定义进度读取 `motion.localFrame/duration/progress/remaining/enterProgress/exitProgress`。勿用全局帧或硬编码帧控制整层显隐。组与同长子层共享时间，独立短层保留原有边界。旧工程保留原接口，升级须在副本中进行。详查 layers。

## 音效跟随操作

各档都把配乐、旁白与动作音效分开。点击、弹窗、转场等音效跟随具体操作或 UI，不能全塞进 Music。每次触发一层，共用音源。给操作层和音效相同的 `link`，音效用 `audio:true, related:true, anchor:操作层ID`。新样板用内置 `AgentSfx`，按触发时机设置 `sync` 为 action（动作帧）、start（入点）、exit（退场开始）或 end（末尾对齐）。事件偏移只由 action 处理一次，有音效时查 layers 的示例。抽查移时、裁剪和完整复制，确保配乐不动。仅有混音成品且无分轨时说明限制，避免叠放重复声音。

## 复用与改稿

- 复用素材、组件和依赖。镜头参数化，重复元素用数据循环按帧绘制。
- 只读取和修改相关场景与属性，保留原 ID、精修值和用户改动。降级不自动合并旧层。
- 多版共用基版，仅配置文案、配色、时长等差异，分别输出，保留原版。

## 工程入口

已有工程先看 runtimeVersion。旧工程用 vidbricks scan 只读扫描，vidbricks migrate <新目录> 转换副本。已开窗口用 studio_projects、studio_layers、studio_preview、studio_apply，传相同的窗口、合成、帧、revision 和操作。以最新草稿为准，应用后由设计师保存。新工程选一种入口，不重复初始化或调用模型。

- CLI 用 `vidbricks init <新目录>`，源码用 `node bin.mjs init <新目录>`，独立 ZIP 完整复制 `assets/project/` 到新目录，勿改原件。
- `generate` 已初始化，用 `video_write` 写入，`video_check` 检查。
- 工程 MCP 用 `video_stage` 暂存，展示 `video_proposal`，用户确认后 `video_apply`，再 `video_check`。工具不能安装或渲染。

## 清单与画面组件

先改 `remotion-agent-project.json`。entry 和 layerEntry 是工具维护的固定入口，保留两个字段。duration 是总帧数，objects 从后向前绘制。id 全工程唯一且稳定，pivot 为画幅内中心，size 为原宽高，默认铺满画幅。from、to 左闭右开。父组用 group:true，子层用 parentId。

```json
{"runtimeVersion":1,"positionVersion":2,"contentVersion":1,"entry":"src/index.tsx","componentVersions":{"Title":1},"compositions":[{"id":"LayeredScene","layerVersion":1,"animationVersion":1,"layerEntry":"src/Stage.tsx","width":1080,"height":1920,"fps":30,"duration":150,"objects":[{"id":"title","name":"标题","component":"Title","pivot":[540,480],"size":[960,160],"scalable":true,"content":{"text":"晨光","color":"#FFDB85"}}]}]}
```

- 内置组件版本均为 1。Title 需要 content.text 和 color。Tile、Disc、Group、Platform 在 props.tint 接收色值。Artwork、Video、Music、AgentSfx 用 content.asset，指定 kind（image、video 或 audio）、default 和 options（每项有 path 与 name）。音频用 audio:true。视频和配乐在 props 中声明 trimBefore，按源帧计。Video.volume 为 0 到 100，Music.loop 为布尔值。
- 内置 Title 默认使用 28 像素粗体。给每行至少预留 40 像素高度，也可显式填写 `typography: {basis: 原文, style: {fontSize: 18, lineHeight: 1.25}, runs: []}` 并按换行后的实际行数预留空间。检查小字和长译文是否完整可读。新生成工程会在浏览器中测量默认标题并尝试适配，显式排版和受保护样式需要单独处理。
- 自定义组件在 `components` 数组声明 name、version、props 与 content，登记 componentVersions。参考样板 Ribbon。在 `src/art.tsx` 从同目录子模块导入，默认导出名称到绘制函数的映射，设置 art 为该路径。组件接收 time、frame、fps、motion、props、width、height、text、color、assetUrl。用传入的 assetUrl 和本地资源，不访问网络、文件系统、时钟或随机数。只引用 React 和 src 内相对模块。勿替换内置组件。
- 只生成必要字段，不能把代码写进 JSON。保留精修文件的 positions、landings，其余差量按需保留。通过 video_guide 按需读取 transform、timing、content、layers。独立 ZIP 的文档位于 references。

## 验收与交付

缺依赖时用 `npm ci --ignore-scripts`。首次抽帧或导出前，用桌面版「插件与工具」准备离线渲染，或运行 `npx --no-install vidbricks prepare`。各档均用 `npm run check`（含 `check --layers`）或 `video_check`。逐条核对 warnings。能运行 CLI 时用 `npm run check -- --edits` 检查模拟编辑，标准样板用 `npm run check -- --frames` 实际抽帧。检查代表帧和转场，重点抽查指定编辑点。按局部等级逐档加测。

- L0 查画面和时长，L1 加查主体移动与改字。
- L2 加查调时、隔离和音画同步，L3 加查父子联动、复制与保存重开。

需要交付成片才运行 `npm run render`，复用未变的渲染结果。简要说明路径、可编辑项、素材限制和未验证项，勿交付凭据或会话记录。
