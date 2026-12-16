# 时间事件接口 v1

使用 `remotion-studio-agent` 0.1.9 或兼容版本。适合自绘逻辑中的离散事件，如入场、切换、落槽；原生可写回的轨道和关键帧继续用 Remotion。接口只编辑整数时点，不重排轨道或编辑任意缓动。

- 清单声明 `timingVersion: 1`，合成里加入 `timing: {duration, events}`。事件包含稳定 `id`、显示 `name`、`base`、`min`、`max`，单位均为合成帧；可选 `context` 显示联动说明、`range: [first,last]` 指定循环区间（含边界）。事件 ID 在工程内唯一。0.1.13 起时间偏移使用安全整数，允许工程按自身总时长声明范围，不设置固定帧数上限。项目可按当前 props 重算范围。
- 从 `remotion-studio-agent/timing` 导入 `timingPreview`，把 `...timingPreview({duration,events})` 放在标有 `positionPreview` 的合成表面；即使项目没有托管位置的对象，也保留这个表面标记。命中代理可用 `timingTarget(id)` 关联事件。
- 画面、音轨及命中区域都用 `eventFrame(values,event)` 计算有效帧；精修数据用 `timing: { [id]: 整数偏移 }`。Studio 订阅草稿，其余环境读保存值。范围及依赖关系由工程负责；插件只做逐帧修改、定位、循环、撤销和保存。
- 迁移旧专用落槽工程时可声明 `legacyKey` 并把对应 `landings` 偏移作为 `eventFrame` 第三个参数。第一次修改此事件时自动转入 `timing`，其余旧事件保留。
