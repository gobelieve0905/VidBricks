# 时间事件接口 v1

离散的入场、切换、落槽使用时间事件。整层时长、裁剪、入退场、关键帧及音效跟随见[图层协议](LAYERS-V1.md#动画与音效同步)。

- 清单声明 `timingVersion: 1`，合成加入 `timing: {duration, events}`。若同时声明合成时长，保持一致。事件包含稳定的 `id`、显示名称 `name` 和整数帧 `base`、`min`、`max`。可选 `context` 说明联动，`range: [first,last]` 指定含边界的循环区间。事件 ID 在工程内唯一。
- 需要跟随动作的图层关联 `eventId`。绑定的音效使用相同 `link` 和对应的 `anchor`，`sync: "action"` 让运行时计入事件偏移。不要再手动叠加一次。
- 精修数据使用 `timing: { [id]: 整数偏移 }`。工具可从 `remotion-studio-agent/timing` 读取 `eventFrame(values,event)`。编辑预览读当前草稿，导出读已保存的值。
- 迁移旧落槽数据时可用 `legacyKey` 标出对应的 `landings` 项，将原偏移作为 `eventFrame` 的第三个参数。修改事件时保留其他旧事件的偏移。
