# 位置与等比缩放接口 v2

`remotion-studio-agent` v0.1.8 / Remotion 4.0.549（Webpack）。它扩展[位置接口 v1](POSITION-V1.md)；旧工程的移动方式与旧数据继续可用。

- 在工程清单设 `positionVersion: 2`。对象除 v1 字段外，声明 `pivot: [x,y]`（未变换时的合成坐标），可选 `group: true`、`parentId` 和 `scalable: true`。父级必须是同合成中的组，可嵌套，不允许循环。`check` 会验证父组和持久化 ID。
- 在绘制时从 `remotion-studio-agent/transform` 调用 `resolveTransforms(objects, values)`。每项返回变换后 `pivot`、有效 `scale`、父级比例 `parentScale`，以及将基础坐标映射到合成坐标的 `x/y` 平移。基础坐标用 `x + scale * baselineX` 及 `y + scale * baselineY`；以 pivot 为中心的图形直接使用返回的 `pivot` 和缩放后的尺寸。
- 在 Studio 内以 `positionPreview({width,height,version:2})` 标记合成面，用 `transformTarget(object,resolved)` 标记每个命中代理，同时提供 v1 的选择元数据。组选区可以用独立矩形；代理在重叠区按绘制顺序命中，组和子项也可从精修选择器临时切换。绘制与命中使用同一变换结果。
- `positions` 保存父坐标中的整数偏移，拖动时插件除以父级有效比例，换算到这一坐标。`scales` 可省略，保存 10–400 的整数百分比，默认 100。缩放以对象 pivot 为中心，组的比例乘到子项；子项自己的偏移和比例不变。保存、冲突校验、撤销沿用 v1。CLI 只读保存后的 JSON。
- v2 只定义轴对齐的平移和等比缩放。旋转、非等比缩放、重排、通用节奏和托管关键帧不在本接口内。原生可写回的关键帧仍由 Remotion 管理。

随包[起步样板](starter/README.md)包含两组自绘对象、独立背景和场景结构。
