# 图层接口 v1

新合成由同一份工程数据驱动预览、编辑和导出。见[起步样板](starter/README.md)、[清单](starter/vidbricks-project.json)和[绘制入口](starter/src/art.tsx)。

## 复用 Stage

工程清单保留 `runtimeVersion:1`、`entry:"src/index.tsx"`，合成保留 `layerEntry:"src/Stage.tsx"`。这两个路径由内置运行时提供，无需创建文件。内置组件在 `componentVersions` 登记版本。项目组件还要在 `components` 声明名称、版本、属性与内容槽，在 `art` 指定的 `src/art.tsx` 里默认导出同名映射，如 `export default {Ribbon}`。

画面组件在以 pivot 为中心的 size 框内绘制。省略 size 时采用画幅宽高。纯组织组用 Group。按需读取 `text`、`color`、`assetUrl`、`props`、`width`、`height`、`time`、`motion` 和 `fps`。素材来自工程目录。自定义异步绘制用 `waitUntil(name, promise)` 通知当前帧就绪。只用确定的输入，避免依赖系统时间、实时网络或随机数。

## 工程

复制继承清单动画的图层时，精修记录用 `copyOffset` 保存副本在两个轴上的等量偏移，读取时整轨平移，保留与源轨道的联动。显式编辑副本关键帧后使用独立轨道，避免重复叠加偏移。没有此字段的旧副本保持原样。

用 `vidbricks init` 或独立 Skill 的样板保留 package.json、锁文件、vendor、工程清单和精修 JSON。清单声明 `positionVersion:2`、`contentVersion:1`。每个合成声明 `layerVersion:1`、`animationVersion:1`、`id`、`width`、`height`、`fps`、整数总帧数 `duration` 和 `objects`。

每个实例一条记录。ID 用英数开头，最多 80 个英数、冒号、横线或下划线，整个工程唯一，改名和排序后不变。每行声明 id、name、component、pivot（全画幅像素）、scalable:true。`group:true` 可含子层，`parentId` 引用本合成组。按数组顺序从后向前绘制，组内顺序独立。`from,to` 为半开帧区间。音轨用 `audio:true`，音量乘 alpha，裁剪入点同时调整素材 trim。属性 `props` 只放渲染实际读取的数字、字符串或布尔值，`options` 提供合法选项数组。默认以 component 作为共享 family。关联动画和音效用相同 `link`，随主实例复制的附属层标记 `related:true`，渲染用 `batch` 查找同一批副本，明确绑定的音效不会改绑到其他实例。`visual` 副本不触发关联事件。命中和素材引用均使用实际实例 ID。

## 操作与 UI 音效

新建工程默认按对象分组。配乐、旁白和音效保留可单调的音轨，跟随所属对象。每个点击、弹窗、转场等触发点使用一个有稳定 ID 的音效实例，同一素材可反复引用。绑定真正控制该动作的图层或组。需要单独移动一次点击时，给这次操作独立图层或时间事件。即使是 L0，也要保留这些操作的时间控制。

例如在 `public/sfx/tap.wav` 已存在、`contentVersion:1` 的新样板中，给 `objects` 添加以下两项，在组件版本表登记 Title 和 AgentSfx。

```json
[
  {"id":"confirm","name":"确认按钮","component":"Title","content":{"text":"确认","color":"#ffffff"},"pivot":[320,180],"size":[160,60],"scalable":true,"from":10,"to":55,"link":"confirm-press"},
  {"id":"confirm-tap","name":"确认按钮 · 点击","component":"AgentSfx","pivot":[0,0],"audio":true,"related":true,"anchor":"confirm","link":"confirm-press","from":24,"to":30,
   "content":{"asset":{"kind":"audio","default":"sfx/tap.wav","options":[{"name":"轻触","path":"sfx/tap.wav"}]}}}
]
```

- `anchor` 指向操作层 ID，`link` 与操作层一致。两层宜放在同一父组。帧区间使用合成的原始帧。按钮后移 6 帧，点击声从第 24 帧移到第 30 帧。只改按钮的移时，单独移动音效可微调相对延迟。
- 按钮动画由 `eventFrame` 驱动时，在按钮上声明 `eventId`。AgentSfx 自动叠加该事件相对 base 的偏移，也可在音效上指定其他 eventId。不要再次叠加同一偏移。声音受主层和父组有效区间裁剪，保留足够的尾音空间。
- 隐藏、删除、隔离主层时音效跟随。“复制完整动画”会带上对应的音效，纯视觉复制保持静音。可在音频面板单独调音量和延迟。
- 按对象分组时，BGM 与主体共用父组和 link，使用 `Music`、`audio:true`、`related:true`、`anchor:主体ID`、`sync:"start"`，from/to 与主体对齐。`props.loop:true` 的同长配乐可跟随出点延长，手动裁过的出点保留。旁白通常不循环。
- 同一首配乐跨镜头时按时段分段引用，`props.trimBefore` 保留连续源偏移。不要把同一配乐挂到同时出现的每个对象上。要求全片独立配乐时，顶层 Music 不设置绑定字段。
- 旧工程先用 `vidbricks scan` 查看支持范围，确认后在副本中将音乐和操作音效拆开。只有混音文件时需另取分轨素材，避免重复播放。

## 运行时

编辑器将当前草稿与清单一起求值。单层检查可输出透明背景。正常导出只读取已保存版本。外部工具可从 `vidbricks/layers` 读取 `layerGraph(scene,values)` 和 `layerFrame(graph,values,frame)`。组件无需订阅编辑器、创建命中代理或重新计算变换。

运行 `vidbricks check --layers` 检查脚本、图层结构、素材和声明。接着在可信工程上实际抽帧并验证点选、保存与重开。

### 层级约定

`layerFrame().rows` 已排为从背景到前景的绘制顺序，按该顺序绘制与生成命中目标。图层树和 `video_layers` 按同级前景在上展示。允许改变父组，以当前 parentId 求值，勿按原始父级硬编码。验收跨组、右键置顶、移出组和多选排序，保存重开并抽帧检查遮挡。编辑器和 MCP 不需要 Pi，勿把 Pi 加入生成工程的依赖。

## 动画与音效同步

新合成在 `layerVersion:1` 旁声明 `animationVersion:1`。旧工程的支持范围见 [迁移说明](README.md#轨道时长与动画)。

以下是同一合成的两条记录，素材需在 public 目录实际存在，并在工程声明 contentVersion 1。

```json
[
  {"id":"label","name":"横幅","component":"Title","content":{"text":"横幅","color":"#ffffff"},"pivot":[320,180],"scalable":true,"from":0,"to":62,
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

`row.time` 是映射后的源帧。未移时的图层从第 98 帧入场时，第 105 帧的 time 为 105，motion.localFrame 为 7。自绘层的生命周期用 motion.localFrame，按整层时长归一化用 motion.progress。`row.motion` 同时作为 motion 参数传给标准样板画面组件。localFrame 从实际入点开始，duration 为有效时长，progress 为 0–1，remaining 为距离排他出点的帧数。enterProgress、exitProgress 为阶段进度。避免用绝对合成帧再次控制整层显隐。用 `sourceToFrame(row, f)` 可从源帧定位合成中的首次触发位置。

绑定音效用 sync 选择触发点。action 默认跟随源动作帧与 eventId 偏移。start 从有效入点播放。exit 跟随退场起点，没有退场时按末尾对齐。end 将音效末尾贴到主层出点。独立 shift 微调延迟，in/out 裁剪源素材。声音保持原速且不会越过主层有效区间。循环声音到下一次触发时截断上一段。对象配乐绑定主体，短动作音效绑定具体操作。

`check --layers` 和 `video_check` 返回 JSX/TSX 文件及可疑行号，固定插值和全局帧诊断只作提示。`check --edits` 在内存中对可编辑图层模拟延长、缩短、移时与完整复制，受父级空间限制。`check --frames` 再用标准 Stage 单独渲染持续显示的图层，检测抽样帧是否全透明。默认抽查自适应且有退场的图层，可用 verifyVisible 显式选择或排除，也可用 `--layer ID` 单独指定。检查还会在各内置标题和富文本图层的中间帧测量文字是否溢出。只检查时不写入文件。`generate` 对新建工程中无指定样式、未锁定且可调整的内置标题尝试适配到 12–28 像素，写入可编辑字号后重新检查。任意自绘、遮挡和混音仍需人工复核。正常预览和导出不会读取验收参数。

## 组合旋转

制作 Agent 的组旋转编译为组上的独立 `keys` 效果，标记 `orbit:true`，角度键使用度数。图层时钟、位置、比例和父组关系仍分别可编辑。渲染时先解析每个轴心的全片坐标和累计朝向，再应用普通效果。未标记的历史效果保留原有行为。通过 `layerFrame` 读取 `tr.pivot`、`tr.scale` 和可选的 `tr.angle`。画面位移换算用 `parentDelta(tr,dx,dy)` 逆转父组旋转及缩放，避免拖动方向随父组改变。自绘 Canvas 继续按每层的中心和比例绘制，组的朝向由宿主统一应用。

## 自绘画面

画面层可在顶层设置 `blendMode`，对已经合成的下方画面进行混合。允许 `normal`、`multiply`、`screen`、`overlay`、`darken`、`lighten`、`color-dodge`、`color-burn`、`hard-light`、`soft-light`、`difference`、`exclusion`、`hue`、`saturation`、`color`、`luminosity` 和 `plus-lighter`。省略时沿用正常覆盖。带独立混合模式的 Canvas 图层单独成面，组和音轨不接受此字段。组件内部的遮罩和裁切见[创作协议](docs/ai-creation-v1.md#跨层混合与组件内遮罩)。

标准图层沿用 React 组件。自绘图层在 components 声明中填写 `"renderer":"canvas"`，在 art 模块的默认导出中按组件名提供准备函数。连续使用同一函数的图层共用一张画布。中间穿插普通组件或其他绘制函数会分成不同画布，逐层保留堆叠顺序。仅导入可信的工程代码。

```js
async function disk({layers, signal}) {
  signal.throwIfAborted();
  return {
    draw(canvas) {
      const ctx = canvas.getContext('2d');
      for (const {row, props} of layers) {
        const [x, y] = row.tr.pivot;
        ctx.globalAlpha = row.alpha;
        ctx.fillStyle = props.tint;
        ctx.beginPath();
        ctx.arc(x, y, 20 * row.tr.scale, 0, 2 * Math.PI);
        ctx.fill();
      }
    }
  };
}
export default {Disk: disk};
```

- 准备函数接收 `frame, fps, width, height, layers, assetUrl, signal`。使用 `assetUrl(path)` 加载已声明素材，并在返回前等候解码。切帧会中止旧请求。`draw` 必须同步绘制，使用画布的实际像素坐标，自己应用每层的变换和透明度。
- `layers` 只含当帧需绘制的实例。每项除组件参数外还可读 `row, scene, values, nodes`。可用 `nodes.get(id)` 查询已离场锚点。请勿修改这些数据。
- 自定义命中区域可在准备结果内增加 `bounds`，以对象 ID 映射到画布坐标 `{left,top,width,height}`。值为 `null` 时跳过该对象。动态中心通过函数属性 `disk.pivot = (row, time, scene, values) => [x, y]` 同步提供。未提供时使用图层设定。
- Canvas 准备结果还可提供逐帧 `hitAreas`，以图层 ID 映射到画布坐标矩形数组 `{left,top,width,height}[]`。用于共享绘制面的粒子等稀疏对象。省略 `bounds` 时用该层所有有效区域的外接矩形定位，区域之间的空隙仍可穿透。显式提供 `bounds` 时以它为准，矩形应位于该层 `bounds` 内。空数组表示普通点击穿透，仍能通过右键选层。单层绘制面可采样透明度，共享面未提供区域或像素不可读时回退到声明范围。
- 合成可显式设置 `"capture":"opaque-canvas"`。仅当画布独占整个画面且完全不透明时直接读取像素。叠层、透明或滤镜会逐帧切回完整合成。
- 无尺寸、无内容和属性的 `Group` 可设 `group: true, audio: true`，用于整理音轨。它本身不播放素材。
