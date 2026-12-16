# 图层接口 v1

发行包 0.2.0 起，所有新合成用同一数据模型驱动 Studio 和导出。可运行样板的画面在 `starter/src/art.jsx`，图层定义在 `starter/remotion-agent-project.json`，共用运行时在 `starter/src/Stage.jsx`。

## 复用 Stage

设置 `layerEntry: "src/Stage.jsx"`，用 `export default {Title, Hero}` 导出与 component 同名的 React 组件。组件在以 pivot 为中心的 size 框内绘制，省略 size 默认画幅宽高。纯组织组不用 size 和绘制组件。视觉元素直接使用 `text/color/asset`、源帧 `time`、已合并的 `props` 及 `width/height`。还可读取 `scene/row/nodes/values`。用 `export const options = {pivot:(row,time)=>…}` 设置动态中心，返回 undefined 时沿用原坐标。事件目标可设置 eventId，动画通过 eventFrame 读取。内置 AgentSfx 已处理音量与裁剪，自定义音轨需自行处理。自建入口时遵循下文协议。

## 工程

根目录必须包含 package.json、可安装的 vendor 包、remotion-agent-project.json、remotion-agent-refine.json（初始为 `{"positions":{},"landings":{}}`）。声明 `positionVersion:2`、项目内的 `entry` 和 `publicDir`。每个合成声明 `layerVersion:1`、`id,width,height`、整数帧 `duration` 或 `timing.duration`、`objects` 和实际连接图层运行时的源码相对路径 `layerEntry`（缺省同入口）。

每个实例一条记录。ID 用英数开头，最多 80 个英数、冒号、横线或下划线，整个工程唯一，改名和排序后不变。每行声明 id、name、component、pivot（全画幅像素）、scalable:true。`group:true` 可含子层，`parentId` 引用本合成组。按数组顺序从后向前绘制，组内顺序独立。`from,to` 为半开帧区间。音轨用 `audio:true`，音量乘 alpha，裁剪入点同时调整素材 trim。属性 `props` 只放渲染实际读取的数字、字符串或布尔值，`options` 提供合法选项数组。默认以 component 作为共享 family。关联动画和音效用相同 `link`，随主实例复制的附属层标记 `related:true`，渲染用 `batch` 查找同一批副本，明确绑定的音效不会改绑到其他实例。`visual` 副本不触发关联事件。命中和素材引用均使用实际实例 ID。

## 操作与 UI 音效

配乐和旁白保持独立。每个点击、弹窗、转场等触发点使用一个有稳定 ID 的音效实例，同一素材可反复引用。绑定真正控制该动作的图层或组。需要单独移动一次点击时，给这次操作独立图层或时间事件。即使是 L0，也要保留这些操作的时间控制。

例如在 `public/sfx/tap.wav` 已存在、`contentVersion:1` 的新样板中，给 `objects` 添加以下两项，并在 art.jsx 中提供 Button 组件。Stage 自带 AgentSfx。

```json
[
  {"id":"confirm","name":"确认按钮","component":"Button","pivot":[320,180],"size":[160,60],"scalable":true,"from":10,"to":55,"link":"confirm-press"},
  {"id":"confirm-tap","name":"确认按钮 · 点击","component":"AgentSfx","pivot":[0,0],"audio":true,"related":true,"anchor":"confirm","link":"confirm-press","from":24,"to":30,
   "content":{"asset":{"kind":"audio","default":"sfx/tap.wav","options":[{"name":"轻触","path":"sfx/tap.wav"}]}}}
]
```

- `anchor` 指向操作层 ID，`link` 与操作层一致。两层宜放在同一父组。帧区间使用合成的原始帧。按钮后移 6 帧，点击声从第 24 帧移到第 30 帧。只改按钮的移时，单独移动音效可微调相对延迟。
- 按钮动画由 `eventFrame` 驱动时，在按钮上声明 `eventId`。AgentSfx 自动叠加该事件相对 base 的偏移，也可在音效上指定其他 eventId。不要再次叠加同一偏移。声音受主层和父组有效区间裁剪，保留足够的尾音空间。
- 隐藏、删除、隔离主层时音效跟随。“复制完整动画”会带上对应的音效，纯视觉复制保持静音。可在音频面板单独调音量和延迟。
- 旧工程按触发点拆出 Music 中的音效调用，去掉原混音里的重复播放。保留原有配乐、旁白和精修。旧 Stage 或程序合成音效可沿用自定义组件，按相同的 audio、related、anchor 和 link 声明。用 `row.cutIn` 与 `row.cutOut` 定位有效片段，从 `row.cutIn - row.offset - row.from` 计算素材裁剪量，音量乘 `row.alpha`。只有混音文件时需另取分轨素材。

## 运行时

```js
import {layerGraph,layerFrame,subscribeIsolation} from 'remotion-studio-agent/layers';
const graph = useMemo(()=>layerGraph(scene,values),[scene,values]);
const {rows,nodes} = layerFrame(graph,values,frame,editing ? solo : []);
```

`editing = isStudio && !isRendering`。仅在 editing 时通过 useLayoutEffect 订阅 subscribeToPositionDraft 和 subscribeIsolation，返回清理函数。values 使用草稿或已保存 JSON。渲染仅使用已保存 JSON。每帧遍历 rows，按 `row.source` 找原始素材或绘制函数，以 `row.id` 为实例键。跳过 !visible 的层。位置使用 `tr.pivot`，或对基准画面应用 `tr.x,tr.y,tr.scale` 一次。动态图层可向 layerFrame 传第 5 个参数 `(row,localFrame)=>[px,py]`。`time` 是移时后的源帧，`cutIn/cutOut` 是含父级裁剪的范围。将 `alpha` 乘入所有绘制操作。使用 `props`（已合并共享属性与实例覆盖），用 contentValue 读取声明过的素材。程序化组没有素材，按子层边界提供选区。动画的锚点从 nodes 读取最终坐标。不可复用原始 objects 数组绘制副本。

Studio 全画幅根元素带 `positionPreview({width,height,version:2})` 和 timingPreview，并声明 `data-layer-frame={frame}` 与 `data-layer-ranges={JSON.stringify(objects.filter(o=>o.from!==undefined||o.to!==undefined).map(o=>[o.id,o.from??null,o.to??null]))}`。时间轴从这些标记读取当前播放帧和合成范围，不读取 Studio 中其他时间轴。命中范围应贴合实际图形；Canvas 组用独立 `transformTarget` 代理提供可选边界。所有 visible 且未 disabled 的视觉实例有 transformTarget(row,row.tr) 和 data-studio-agent-target，值为 JSON.stringify({id:row.id,name:row.name,component:row.component,source:'项目内文件'})。透明命中层与画面同序同坐标，避免父组遮住子项。时间轴可选非当前帧实例，Solo 仅预览。精修文件 layers 按合成 ID 保存 edits、components，包含父级、来源、隐藏、锁定、移时、裁剪、关键帧和复制关系。请通过 SDK 修改，勿重建文件覆盖用户精修。

执行 `remotion-studio-agent check --layers`。它检查脚本、图层结构、引用、运行时接入标记和复制求值。仍需实际抽帧、导入、点选、保存重开验证可视行为。


### 0.3 层级约定

`layerFrame().rows` 已排为从背景到前景的绘制顺序，按该顺序绘制与生成命中目标。图层树和 `video_layers` 按同级前景在上展示。允许改变父组，以当前 parentId 求值，勿按原始父级硬编码。验收跨组、右键置顶、移出组和多选排序，保存重开并抽帧检查遮挡。编辑器和 MCP 不需要 Pi，勿把 Pi 加入生成工程的依赖。

## 动画与音效同步

新合成在 `layerVersion:1` 旁声明 `animationVersion:1`。未声明的旧合成保留源帧、父裁剪及旧版音效偏移规则。旧的项目依赖也需要升级，见 [迁移说明](README.md#轨道时长与动画)。

以下是同一合成的两条记录，素材需在 public 目录实际存在，并在工程声明 contentVersion 1。

```json
[
  {"id":"label","name":"横幅","component":"Title","pivot":[320,180],"scalable":true,"from":0,"to":62,
   "link":"dismiss","timeMode":"adaptive","verifyVisible":true,
   "animation":{"enter":{"type":"fadeIn","duration":8},"exit":{"type":"scaleOut","duration":11}}},
  {"id":"dismiss-sfx","name":"收起声","component":"AgentSfx","audio":true,"pivot":[0,0],
   "link":"dismiss","related":true,"anchor":"label","from":51,"to":57,"sync":"exit",
   "content":{"asset":{"kind":"audio","default":"close.wav","options":[{"name":"收起","path":"close.wav"}]}}}
]
```

`animation.enter` 可选 fadeIn 或 scaleIn，`exit` 可选 fadeOut 或 scaleOut，duration 为正整数帧。入退场分别乘到图层及其子级的透明度或缩放上。Stage 自动处理，组件不重复应用。自适应停留遇到很短的片段会压缩入退场，保留一帧完整显示。同源区间的子层默认跟随父组。单独移时、修剪或指定源素材裁剪的子层保留独立边界。

| timeMode | 源帧和事件行为 |
| --- | --- |
| adaptive | 默认。保持入退场速度，延长中段时停在退场前一帧 |
| stretch | 将整个源区间按比例映射至有效区间，关键帧和事件一同变速 |
| loop | 重复原片段，动作声与退场声逐周期触发 |
| hold | 超过源时长后保持末帧，动作声只触发一次 |
| source | 源帧只随移时变化，修剪不会重置播放头，适合媒体 |
| custom | 保持线性源帧，组件用 motion 自定义内部时序 |

`row.time` 是映射后的源帧。`row.motion` 同时作为 motion 参数传给标准样板画面组件。localFrame 从实际入点开始，duration 为有效时长，progress 为 0–1，remaining 为距离排他出点的帧数。enterProgress、exitProgress 为阶段进度。避免用绝对合成帧再次控制整层显隐。用 `sourceToFrame(row, f)` 可从源帧定位合成中的首次触发位置。

绑定音效用 sync 选择触发点。action 默认跟随源动作帧与 eventId 偏移。start 从有效入点播放。exit 跟随退场起点，没有退场时按末尾对齐。end 将音效末尾贴到主层出点。独立 shift 微调延迟，in/out 裁剪源素材。声音保持原速且不会越过主层有效区间。循环声音到下一次触发时截断上一段。不要给配乐绑定操作层。

`check --layers` 和 `video_check` 返回 JSX/TSX 文件及可疑行号，固定插值和全局帧诊断只作提示。`check --edits` 在内存中对可编辑图层模拟延长、缩短、移时与完整复制，受父级空间限制。`check --frames` 再用标准 Stage 单独渲染持续显示的图层，检测抽样帧是否全透明。默认抽查自适应且有退场的图层，可用 verifyVisible 显式选择或排除，也可用 `--layer ID` 单独指定。任意自绘、遮挡和混音仍需人工复核。正常预览和导出不会读取验收参数。
