# VidBricks 精细化编辑协议 v1

精修操作使用 `vidbricks-refine.json` 图层差量和 `applyRefineOperations` 校验。新增图层、组件与版本信息随工程清单保存。图层、共享组件、动画、事件时间、AI 提议和 VidBricks 手动编辑都提交到草稿；只有用户在 VidBricks 保存后才写入工程。应用级外部调用必须明确指定 project、windowId、composition、frame 和从当前图层快照取得的 revision。

## 先读取，再预览，再应用

1. `studio_projects` 找工程及在线编辑窗口。通过工程名让用户选择，再使用精确 project ID 和 windowId。
2. `studio_layers` 读取当前草稿。目标明确时用 query 或 selectedOnly 直接查详情。浏览时用 summary:true 和 limit，按 offset 翻页。摘要只供定位，修改前去掉 summary 查目标详情。读取 keys、props、family、parentId、order、当前采样位姿、sourceFrame、裁剪范围、隐藏/锁定状态。
3. 根据用户表达换算一个到多个原子操作。精确使用读到的 ID、属性名、范围和枚举值。对相对值按当前值计算；多属性坐标变换要按父级再子级的顺序。
4. `studio_preview` 携带与读取相同的选择器和 revision。operations 可加 changesOnly:true。仅当响应带 changesOnly:true 时，rows 只列当前帧有变化的完整行，total 为原总行数。结构变化或无法区分时返回完整树。与读取结果对照目标和关联变化，再向用户说明。
5. 用户确认后，以完全相同参数调用 `studio_apply`。如果 revision 过期，重新读取和预览，不复用旧补丁。应用进入 VidBricks 撤销历史，不保存文件。保存、撤销、重做和渲染均在 VidBricks 完成。

## 精细操作

通用 operation 形状：`{"op":"...","id":"稳定图层或事件 ID","value":...}`。一次调用最多 30 个 operation；同一对象同一属性不要重复。

- `move`: `[dx,dy]` 相对画面像素。`position`: `[x,y]` 父级局部的绝对偏移。`scale`: 绝对百分比，10–400。选定帧修改已有动画时，工具会改变该帧姿态关键帧。
- `layer`: 局部图层补丁 `{name,hidden,locked,opacity,shift,in,out,order,props,keys,keyEdits}`。只修改清单已声明的 props，并遵守 `options`、`ranges` 和类型。in/out 是源时间轴帧；shift 是父时间轴偏移。裁剪必须满足出点晚于入点。
- 在 `animationVersion:1` 合成中，`layer` 还接受 `timeMode`、`animation` 和绑定音效的 `sync`。时间模式可选 adaptive、stretch、loop、hold、source、custom。sync 可选 action、start、exit、end。animation 整体替换，修改一端时保留另一端，用空对象关闭效果。示例 `{"op":"layer","id":"title","value":{"out":177,"animation":{"exit":{"type":"scaleOut","duration":11}}}}`。读取图层时检查 motion、timeMode 和 anchorId，主层移动时无需给关联音效再加相同 shift。
- 用 layer 的 value.keyEdits 只更新已有源帧，例如 `{"op":"layer","id":"scene:title","value":{"keyEdits":[{"f":24,"x":120}]}}`。保留其他字段、其他帧和保护项。重复帧、缺失帧、同时传 keys 都会被拒绝。已有轨道的 layer.opacity 在当前源帧生效，新增键会拆分原缓动，保持其他通道原有的运动节奏。
- `keys`: 替换该层完整关键帧数组，形如 `[{"f":0,"x":0,"y":0,"scale":100,"opacity":100,"ease":"smooth"}]`。f 是严格递增的源帧。坐标、缩放和透明度均需在支持范围内。ease 可为 linear、smooth、in、out、hold 或四个 0–1 数值的 cubic Bezier。先读取现有数组，保留未要求改动的关键帧和通道值。关键帧按指定当前帧解释时，move/scale 自动编辑该帧的动画姿态。
- `component`: `id` 是准确的 family ID，value 是该 family 已声明的属性补丁；会同时影响该 family 的所有实例。只有用户明确要求统一改共享组件时才使用。单实例改动使用 `layer` 的 `props`。
- `frame`: 已声明事件的绝对合成帧，受事件范围限制。
- `duplicate`: visual、full 或 detached。选择模式说明副本是否保留关联事件和是否保持共享 family。
- 图层排列 action：up、down、front、back、above、below、inside、out、group、delete。inside/out/above/below 使用指定 target；跨组默认保留画面位置、缩放及源帧，可由 inheritTime 选择继承父时间。

尊重 locked 图层、不可编辑素材和引用边界。不要通过直接写文件、源代码替换或工程路径绕过 VidBricks 草稿。若用户要求的效果不在开放属性中，说明缺少的属性或源码能力；不能声称预览或渲染已经验证。

## 示例

把当前选中标题在当前帧右移 12px：

```json
{"op":"move","id":"scene:title","value":[12,0]}
```

更换标题实例颜色（仅当 props 中存在该颜色属性）：

```json
{"op":"layer","id":"scene:title","value":{"props":{"color":"#FF8844"}}}
```

将颜色改为该 family 全部共享实例的默认值：

```json
{"op":"component","id":"Title","value":{"color":"#FF8844"}}
```

将图层入点后移 8 源帧，并保留现有关键帧：

```json
{"op":"layer","id":"scene:title","value":{"in":8}}
```

编辑标题的第 24 源帧姿态：

```json
{"op":"layer","id":"scene:title","value":{"keys":[{"f":0,"x":0,"y":0,"scale":100,"opacity":100,"ease":"smooth"},{"f":24,"x":120,"y":0,"scale":110,"opacity":100,"ease":"out"}]}}
```

先读取当前帧姿态，再将该姿态右移 12px：

```json
{"op":"move","id":"scene:title","value":[12,0]}
```

以上 operation 都需先预览；只在用户确认后应用。

The internal Pi proposal format can express multiple selected IDs as `{\"op\":\"arrange\",\"id\":\"first-selected-id\",\"value\":{\"action\":\"group\",\"ids\":[\"first-selected-id\",\"second-selected-id\"]}}`. App MCP, CLI and external client plugins use the equivalent top-level action plus `ids` and `target`.

## Pi

「AI 创作与改稿」的精修模式通过相同的结构化操作验证器提交提议，工具本身不直接写文件。它接收当前完整图层目录、选择、采样世界位姿、局部偏移、关键帧、共享 family 覆盖、图层父子和堆叠顺序、裁剪及属性约束。VidBricks 中的 AI 提议经过预览后，再接受到当前草稿；接受后仍可撤销，保存需用户操作。

若用户把本地 VidBricks 操作授权给独立 Pi 客户端，可安装同一应用级 VidBricks Pi 扩展；它和应用级 MCP/外部插件使用同一 revision 检查及窗口绑定。

## 边界

AI 工具修改编辑器参数和工程源码是两类操作。普通实例位姿、图层时序、层级、共享属性、素材覆盖及声明动画可以走图层协议。改变未声明的绘制逻辑、效果算法、任意表达式或 React 组件代码需要项目源码修改和独立审阅；图层 API 不会伪装成这些源代码修改。

自动化单位/集成覆盖见仓库测试；跨平台渲染、长时父组运动的整段世界轨迹烘焙及外部客户端 UI 必须在对应目标环境实测。

本协议适用于任意遵循 `layerVersion:1` 的合成。VidBricks 导入时读取工程声明，不要求 AI 提供方、模型、Pi 或每工程连接配置。

## 复用工程效果

`studio_layers` 可返回资源摘要 `resources`。按当前工程中的 `kind: "effect"` 和 ID 追加效果，例如 `{"op":"layer","id":"hero","value":{"effect":{"id":"已导入的效果ID","params":{"strength":1.2,"delay":0.05}}}}`。只需提供要覆盖的参数，延迟和持续时间单位为秒。操作走原有预览、作用域、属性保护、确认和撤销流程。已有实例保留。不要在普通改稿中写入外部绘制源码。
