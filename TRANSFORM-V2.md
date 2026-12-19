# 位置与等比缩放接口 v2

新工程由内置 Stage 处理[位置数据](POSITION-V1.md)、缩放和嵌套层级。

- 在工程清单设 `positionVersion: 2`。对象除 v1 字段外，声明 `pivot: [x,y]`（未变换时的合成坐标），可选 `group: true`、`parentId` 和 `scalable: true`。父级必须是同合成中的组，可嵌套，不允许循环。`check` 会验证父组和持久化 ID。
- 在外部工具中从 `vidbricks/transform` 调用 `resolveTransforms(objects, values)`。每项返回变换后 `pivot`、有效 `scale`、父级比例 `parentScale`，以及将基础坐标映射到合成坐标的 `x/y` 平移。基础坐标用 `x + scale * baselineX` 及 `y + scale * baselineY`。以 pivot 为中心的图形直接使用返回的 `pivot` 和缩放后的尺寸。
- 自定义组件使用输入的局部宽高绘制。Stage 统一生成命中区域和可视变换。重叠区域按绘制顺序选择，也可在图层树直接选择组或子项。
- `positions` 保存父坐标中的精确偏移，拖动时编辑器逆向应用父级旋转和缩放，换算到这一坐标。`scales` 可省略，保存 10–400 的百分比，位置和缩放均可保留小数，默认 100。缩放以对象 pivot 为中心，组的比例乘到子项。子项自己的偏移和比例不变。保存、冲突校验、撤销沿用 v1。CLI 只读保存后的 JSON。
- v2 定义轴对齐的平移和等比缩放。关键帧、裁剪与重排使用[图层协议](LAYERS-V1.md)。

随包[起步样板](starter/README.md)包含两组自绘对象、独立背景和场景结构。
