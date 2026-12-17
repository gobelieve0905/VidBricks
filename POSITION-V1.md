# VidBricks 工程中的位置数据

已有工程保留 `remotion-agent-refine.json` 中的 `positions` 和 `landings`。新工程使用 [位置与缩放 v2](TRANSFORM-V2.md)，在清单顶层声明 `runtimeVersion: 1` 和 `positionVersion: 2`。旧工程先运行 `vidbricks scan`，按报告转换到新目录。

- 在 `remotion-agent-project.json` 的合成内声明尺寸和 `objects`。每个可移动对象都有固定的 `id`、`name`、`component` 和 `pivot`。为 ID 加合成前缀能避免跨合成重复。改名或排序时保留 ID。
- `positions` 以对象 ID 为键。值为父坐标系中的水平、垂直偏移，各轴为 ±4096 范围内的整数像素。`{"positions":{"scene:title":[24,-8]},"landings":{}}` 将标题右移 24 像素并上移 8 像素。`landings` 保留旧事件的兼容数据。
- 内置 Stage 处理坐标、命中、隔离和草稿。自定义组件在框内绘制，避免重复加位置偏移。可用 `remotion-studio-agent/position` 的 `positionOffset` 或 `translatePoint` 在工具中读取兼容数据。
- 编辑器提供拖动、撤销、重做、保存和版本冲突处理。CLI 和成片只读取已保存的数据。验证时可拖动[样板](starter/README.md)中的一个实例，撤销后检查还原，再保存重开并抽取同帧对照。
