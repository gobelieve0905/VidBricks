# VidBricks 精细化编辑协议 v1

先确定正在修改哪份稿件。通过编辑器连接的客户端和窗口插件可读取当前未保存草稿。工程 MCP 读取绑定目录和本次暂存内容。独立 CLI 的 `layers` 读取磁盘工程。三者使用相同的实例 ID、选区校验和时间边界，各自的版本号只用于对应入口。

## 窗口选区与候选

1. `studio_projects` 列出在线窗口。按用户要求匹配工程和窗口，只有目标不明确时才询问。后续调用沿用准确的 `project` 和 `windowId`，不按窗口前后顺序猜测。
2. `studio_layers` 读取草稿。用 `selectedOnly:true` 取得选区及可复用的 `scope`，也可用 `query` 按名称、组件或 ID 查找。用 `summary:true` 配合 `limit`、`offset` 浏览，再去掉摘要读取目标详情。核对 `composition`、`frame`、`revision`、实例、父组、同族对象、锁和已有轨道。区分用户的修改目标与参考对象。
3. `studio_preview` 携带相同的窗口、合成、帧号和草稿 `revision`，提交 `scope` 及操作。返回的 `candidate` 指向经过范围校验的内存候选。可加 `changesOnly:true`，响应同样标明该字段时，`rows` 只含当前帧的变化行，`total` 为原行数。遇到排序或结构变化可能返回完整树。
4. 可在同一候选上反复观察、编程和试改。继续时传原稿 `revision` 和最新 `candidate`，自动沿用选区和时段。省略 `candidate` 可从当前草稿重新试做。旧候选随新预览或草稿变化失效。放弃本次候选可调用 `video_discard`，将 `revision` 设为该 `candidate`。
5. 展示结果及关联影响，用户确认后调用 `studio_apply`，传窗口、合成、原稿 `revision` 和最终 `candidate`，无需重发操作。单次预览仍支持原样重发预览参数。版本过期时重新读取和预览。整次应用在窗口内可一步撤销，工程保存由用户在 VidBricks 完成。

## 如何限定改动

- 单个或多个实例使用 `{"kind":"selection","ids":["cards:a:tile"]}`。选择组时会纳入子层。工具允许查看邻近画面，写入仍受约定范围限制。
- 局部时段使用 `{"kind":"range","from":20,"to":40,"targets":["cards:a:tile"]}`。包含第 20 帧，截止到第 40 帧之前。当前镜头用 `{"kind":"shot","targets":["cards:a:tile"]}`。省略 `targets` 表示该时段内全部实例。跨越时段的轨道可通过清单中的 `regions` 局部覆盖。旧工程缺少 `runtimeVersion:1` 时只支持整轨精修。
- 全合成用 `{"kind":"all"}`。已明确指向单个实例时传入实际 ID。共享属性、变量、父子关系和关联事件可能扩大影响，遇到范围外对象时改用实例属性或独立图层。锁和受保护属性须保留。
- `studio_layers` 详情中的 `local.position` 是局部偏移，`local.scale`、`local.opacity` 是可编辑的百分数。顶层 `scale`、`alpha` 是合成后的倍率。写入 95% 透明度用 `opacity:95`。数值 `0.95` 表示 0.95%，也适用于音量。检查 `warnings`，按实际目标决定是否调整。

例如，以下为 `studio_preview` 的改动字段，调用时补上当前窗口和草稿选择器。

```json
{
  "scope":{"kind":"range","from":20,"to":40,"targets":["cards:a:tile"]},
  "operations":[{"op":"layer","id":"cards:a:tile","value":{"opacity":95}}],
  "changesOnly":true
}
```

## 观察和试验

- 窗口 `studio_layers`、`video_frames`、`video_pick`、`video_audio` 可传 `candidate` 观察精修结果。图像和声音工具传 `original:true` 读取原稿。也可用 `video_pick` 的 `source:"original"`。比较时使用同一时刻、裁切和分辨率。上例可查 `frames:[19,20,39,40]`，确认时段内目标变化、时段外与共享实例保持原样。
- `video_workspace` 用 `action:"watch"` 和自选 `frames` 在后续写入时自动回看，用 `unwatch` 停止。用 `capture`、`source:"draft"`、`candidate`、`frame` 和 `path:"work/test.png"` 保存候选实帧，用 `view` 对照多个路径。历史图片只代表当时的版本。
- 通过 `video_guide` 读取 `workspace` 专题。可用 `video_run` 运行隔离脚本，分析采样或生成修改参数。自主选择检查方式和试验次数。只报告实际观察到的结果。操作校验、已取帧、整片验收和用户接受各有独立含义。

## 精细操作

每项形式为 `{"op":"move","id":"scene:title","value":[12,0]}`。每批最多 30 项，同一对象的同一属性合并为一项。父子同时修改时先处理父级。

| 操作 | 取值和影响 |
|---|---|
| `move`、`position`、`scale` | `move` 传画面像素增量 `[dx,dy]`。`position` 传父级局部的绝对偏移 `[x,y]`。`scale` 传 10–400 的绝对百分比。有动画轨道时更新当前姿态。编辑器的“应用到整个轨道”会按当前姿态计算统一倍率，覆盖该实例的全部关键帧并保留原有相对动画。 |
| `layer` | 实例补丁可改 `name`、`hidden`、`opacity`、`shift`、`in`、`out`、`order`、`props`、`keys` 或 `keyEdits`。只使用声明的属性、枚举和范围。入出点是源帧，偏移是父时间轴帧。 |
| `component` | 传准确的 `family` ID 和已声明的共享属性。仅在用户要求统一修改同族实例时使用。额外传 `scale` 时，按当前参考根实例计算统一倍率，同步同族全部根实例的完整缩放轨道，保留各实例相对动画。 |
| `frame` | 将已声明事件移至允许范围内的绝对合成帧。 |
| `duplicate` | 按是否保留子层、事件关联和共享定义选择 `visual`、`full` 或 `detached`。 |
| `arrange` | 可选 `up`、`down`、`front`、`back`、`above`、`below`、`inside`、`out`、`group`、`delete`。按需传 `ids`、`target`。跨组默认保留画面位置、缩放与源帧，可用 `inheritTime` 继承父时间。外部也支持顶层 `action` 配合 `ids`。 |

在 `animationVersion:1` 合成中，`layer` 还接受 `timeMode`、`animation` 和绑定音效的 `sync`。时间模式包括 adaptive、stretch、loop、hold、source、custom。同步点包括 action、start、exit、end。动画整体替换，修改一端时保留另一端，传空对象关闭效果。核对 `motion`、`sourceFrame` 和 `anchorId`，避免给跟随音效重复加偏移。

画布命中自定义组件的内部子层时，移动、缩放、对齐和吸附统一定位到最近的组件根层，组件内部子层随根层一起变换。普通 `Group` 仍按图层树的当前选择处理。

用 `keyEdits` 只改已有源帧，保留其余键和通道。重复帧、缺失帧或同时传 `keys` 会被拒绝。要新增、删除或重定时时先读取原始 `keys`。写入完整轨道时 `f` 必须严格递增，缓动可用 linear、smooth、in、out、hold 或四个 0–1 的 cubic Bezier 数值。

以下是可分别使用的操作示例。

```json
[
  {"op":"layer","id":"cards:a:tile","value":{"props":{"tint":"#FF8844"}}},
  {"op":"layer","id":"scene:title","value":{"keyEdits":[{"f":24,"x":120}]}},
  {"op":"arrange","id":"cards:a","value":{"action":"group","ids":["cards:a","cards:b"]}}
]
```

## 新增图层与私有绘制

当现有属性不足以表达效果时，可在母版选区旁添加独立图层。用 `layers` 传原层 `anchor`、名称、类型和画布百分比中心坐标及宽高。支持 rectangle、ellipse、text、drawing。默认保留原对象，用户要求替换表现时才传 `replace:true`，核对 `losses` 中的手调与动效影响。新图层的有效时段受关联层和选区共同限制。

```json
{
  "scope":{"kind":"selection","ids":["cards:a:tile"]},
  "layers":[{"anchor":"cards:a:tile","name":"高光","kind":"ellipse","color":"#FFF4B8","x":35,"y":42,"width":5,"height":3}]
}
```

使用 `kind:"drawing"` 时需提供新的 `component` 名称、相应 `components` 声明和 `drawings` 文件映射，入口为 `drawings/art.tsx`。通过 `video_guide` 的 `authoring` 专题核对绘制约定。保留其他实例的原始实现，检查合成和单层画面。已有工程效果可以按 `resources` 中的标识引用，例如 `{"op":"layer","id":"hero","value":{"effect":{"id":"已导入的效果ID","params":{"strength":1.2,"delay":0.05}}}}`。时间参数以秒计。

## 原生会话、工程 MCP 与 CLI

- 收到临时邀请时用 `studio_task` 传 `ticket`、`tool` 和 `args`。`request` 取得原话和附图，`list` 查看工具，`help` 查看 `args.name` 对应的参数。编辑器负责取回，不调用应用命令。独立窗口可以给 `video_run`、`video_read`、`video_check` 和观察工具传相同的 `candidate`。脚本可写入 `work/` 下的修改 JSON，由 `studio_preview` 的 `workFile` 指向它。`revision`、`candidate`、范围和帧留在调用参数中。

- 选定的原生客户端可以从编辑器接收草稿和选区。已有终端或 APP 会话可使用交接内容，窗口客户端可以用 `studio_selection` 直接查询。支持 `operations`、按 ID 修改的 `objects` 或绑定到 `anchor` 的 `layers`。能查看原稿与试改稿，继续编辑当前候选。完整说明见[原生 Agent](docs/native-agents.md)。
- 工程 MCP 用 `video_layers` 读取当前暂存稿。用 `video_edit_layers` 传相同的范围和修改字段。后续追改使用每次返回的新 `revision`，沿用首次限定的范围。`video_layers` 或画面工具传 `original:true` 可读磁盘基线。核对 `video_proposal` 各页和实际预览，用户确认后用提案版本调用 `video_apply` 写入工程。用 `video_discard` 丢弃暂存稿。文件未变时可用 `video_undo` 撤销上次应用。
- 已打开窗口可用 `vidbricks app selection`、`vidbricks app projects`、`vidbricks app layers -`、`vidbricks app preview -`、`vidbricks app apply -`，减号表示通过标准输入传对应 JSON。只操作磁盘工程时，在工程目录执行 `vidbricks layers list` 取得版本，`vidbricks layers -` 传入含 `composition`、`frame`、`revision`、`scope` 和操作的 JSON。可加 `frames` 数组与 `maxEdge` 返回原稿和候选的对照图。默认预览，确认后重发同一请求并显式加 `--apply` 才写入。工程差量保存到 `vidbricks-refine.json`，区间、增层和组件声明按需更新 `vidbricks-project.json`。
