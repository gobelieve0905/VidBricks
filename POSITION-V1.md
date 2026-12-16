# 可编辑 Remotion 工程标准 v1：位置

发布接口：`remotion-studio-agent` 0.1.7 起的 `remotion-studio-agent/position`。目标环境为 Remotion 4.0.549 / Webpack。普通交互图层优先交给 Studio 原生写回；自绘实例以下列协议接入。旧的未声明版本的预览标记仍可用。

- **项目清单**：`remotion-agent-project.json` 声明 `positionVersion: 1`、相对入口 `entry` 和 `compositions`。每个合成声明 `id/width/height/objects`，每个对象声明 `id/name/component`。对象 ID 在精修文件内唯一，建议加合成前缀；不要用会随重排变化的数组下标。清单供 `remotion-studio-agent check` 静态检查。
- **画布绑定**：仅在 Studio、非渲染模式下使用 `positionPreview({width,height})` 标记完整、轴对齐的合成面。可移动对象的命中元素同时设置 `positionTarget(id)` 与 JSON 形式的 `data-studio-agent-target`（包含 `id/name/component`，可加 `source/instance`）。为触控设 `touch-action:none`。命中代理与真实绘制使用同一坐标。
- **预览及渲染**：项目导入根目录 `remotion-agent-refine.json`（初始 `{ "positions": {}, "landings": {} }`）。Studio 可通过 `subscribeToPositionDraft` 获取未保存参数（`null` 表示使用已保存值）。`translatePoint` 或 `positionOffset` 把位置偏移应用到实际渲染和命中区域。偏移为有符号整数合成像素，每轴 ±4096。CLI 只读文件；预览不能把命中代理画入成片。
- **保存与隔离**：插件统一处理输入、拖拽、撤销、重做、保存与版本冲突。项目决定父子联动和局部坐标的转换。`landings` 是旧项目兼容字段；本标准没有定义通用节奏、组缩放、嵌套变换或 Pi 结构化编辑。

随包[起步样板](starter/README.md)包含可独立安装的变换接口 v2 示例。验收要求：至少两种不同自绘对象，同一安装包、同一套插件代码；拖动只改变目标的实际像素，撤销/放弃能还原，保存重开和 CLI 抽帧一致。
