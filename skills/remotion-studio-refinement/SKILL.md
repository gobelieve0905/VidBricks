---
name: remotion-studio-refinement
description: 根据需求或素材制作、修改和导出 Remotion 视频，保留可在 Remotion Studio Agent 中精修的工程。适用于快速出片、局部改稿和精细分层。
---

# 快速制作 Remotion 视频

先实现用户要看的画面、动作和节奏。尊重指定的素材、时长、画幅、风格和交付格式。缺省项按用途合理决定，只有关键素材或方向无法确定时再问。直接写工程。除非用户要求，省去逐镜头清单、方案复述和单独的编辑说明。

## 按编辑意图分层

- 只要成片或快速预览、没有独立编辑要求时，可用一个场景组件完成画面，镜头内部自由编排。
- 默认只给需要独立移动、替换、改字或调时的内容建层，如背景、主角、标题、字幕和独立音轨。杯子的高光、纹理和阴影随杯子绘制。成百个粒子由一个组件按帧生成。动态效果可以很丰富，图层数量按需求决定。
- 用户指定的对象必须能独立编辑。例如要求蒸汽单独调速，就给蒸汽自己的 ID 和速度参数。要求逐物件分层、嵌套或独立复制时，按要求细分。合成素材先整体使用，需分离时核实是否有可用素材，说明实际限制。
- 改稿只读相关场景和属性，保留现有 ID、精修值及用户改动。只拆本次需要单改的部分。重复镜头共用组件和数据，动画由帧驱动。

## 直接开工

已有工程原地增量修改。新工程使用以下一种入口，避免重复初始化或再调用另一个模型。

- 本地有 CLI 用 `remotion-studio-agent init <新目录>`，源码仓库用 `node bin.mjs init <新目录>`。独立 ZIP 可直接复制本 Skill 的 `assets/project/` 到新目录，保留 vendor、锁文件和两份 JSON。不要改样板原件。
- `generate` 已初始化工程，用 `video_write` 写文件，`video_check` 检查。只返回简短结果。
- 工程 MCP 用 `video_stage` 暂存改动，展示 `video_proposal`，用户确认后 `video_apply`，再 `video_check`。这些工具不能安装或渲染。

## 新样板通常只改两个文件

1. `remotion-agent-project.json` 用下面的结构替换示例。沿用 LayeredScene 和入口可复用导出脚本。duration 是总帧数，objects 从后往前排列。每个对象的 id 全工程唯一且稳定，pivot 是画幅内中心坐标，size 是未缩放的宽高，省略时铺满画幅。可选 from、to 为左闭右开帧区间。
2. `src/art.jsx` 导入 React，定义画面并用 `export default {Title}` 导出组件表。保留原入口 `src/index.jsx`。每个 component 对应一个 React 组件，在自己的框内绘制。组件接收 `{time,row,props,width,height,text,color,asset}`，用源帧 time 驱动动画，片段内帧为 `time - (row.from ?? 0)`，文案和颜色从传入值读取。整层运动可在同一文件加 `export const options={pivot:(row,time)=>[x,y]}` 同步命中位置，其他层返回 undefined。Stage 已处理变换、透明度、复制、选中、草稿与导出，无需重写。

```json
{"positionVersion":2,"contentVersion":1,"entry":"src/index.jsx","compositions":[{"id":"LayeredScene","layerVersion":1,"layerEntry":"src/Stage.jsx","width":1080,"height":1920,"fps":30,"duration":150,"objects":[{"id":"title","name":"标题","component":"Title","pivot":[540,480],"size":[960,160],"scalable":true,"content":{"text":"晨光","color":"#FFDB85"}}]}]}
```

仅在需要时查对应协议。旧版没有 Stage 或要自建渲染入口时查 layers，父子变换查 transform，离散事件查 timing，可替换素材查 content。工具可用 `video_guide` 按 document 读取，ZIP 见 `references/`，源码见发行根目录的对应协议文件。自建入口保留 layerVersion 1，预览与导出共用 layerFrame，导出只读保存值。音轨按 row.alpha 调音量并同步裁剪。

## 验收与交付

复用已安装依赖。新工程需要时用 `npm ci --ignore-scripts`。运行 `npm run check`（含 `check --layers`），抽查代表帧、转场和用户指定的编辑点。按要求用 `npm run render` 交付成片和工程，复用已完成的渲染。只要预览或工程就按需导出。仅在修改编辑运行时或用户要求全面验收时，扩展到交互、保存重开和导出对照。明确未验证项、缺失素材和交付路径，不交付凭据或会话记录。
