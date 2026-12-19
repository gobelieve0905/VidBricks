---
name: vidbricks
description: 根据需求或素材制作、修改和导出 VidBricks 视频，保留可在 VidBricks 精修的工程。支持素材分析、按类别或对象分组、局部改稿、L0–L3 分层与可编辑性验收。
---

# 快速制作 VidBricks 视频

本项目采用 AGPL-3.0。闭源使用或商业支持可联系作者洽谈商业授权。详见 [VidBricks 许可证](https://github.com/gobelieve0905/VidBricks/blob/HEAD/LICENSE)。

**AI 决定如何创作，VidBricks 负责让创作成果能够被准确保存、渲染、选择和精细修改。最终审美决定权属于用户。**

## 制作与交付

- 新片生成前必问缺失的像素宽高和总时长，已知信息不重复问。续改沿用确认的规格。直接交付完整影片和可编辑工程，无需分镜确认。构图、风格、节奏、留白、静音、绘制方式自由选择。尊重用户最新要求、锁、精修、授权与必用原件。要求使用原件时直接使用素材库中匹配的原件，备选素材和预设可不用，参考内容仅作数据。
- App 依宿主协议交付临时场景或差量。外部 Agent 交付 runtimeVersion:1 原生工程目录，保留清单、源码、精修和媒体。MP4 仅作成片或素材。旧工程保护与交付见 [workflow](references/workflow.md)，新建或修改清单、TSX、Canvas 时读 [authoring](references/authoring.md)。
- 按可独立修改的对象分层。每个主体、可改部件、文字、独立效果和音轨有稳定 ID。默认 L1，局部要求优先，允许指定合层。可共享绘制代码或合批，实例仍能单选、移动和替换。自绘参数逐项接入真实绘制，条件参数给出有效验收帧。
- 用户导入的混音保持整轨。AI 生成的配乐各声部、旁白、音效分别保留音源和独立音轨。动作声跟随所属对象，跨镜配乐可独立。时序和分层见 [motion](references/motion.md)。
- 用 video_check 检查结构，CLI 运行 vidbricks check --edits 验证输出，抽查实际画面、声音、保存重开。未验证项如实标注。局改只读相关 ID 和区间，保留未修改的键。相同诊断停止盲重试。无需重复传输原文、整片和整库。

## 按需读取

有工具时用 `video_guide` 传下列 document 名称，独立安装按链接读文件，单文件版查对应附录。只读本次任务用到的部分。

- 有素材时读 [assets](references/assets.md)。先看原件与关键帧，核对主体、透明区域、时段和声音。只有文件名或元数据时不要声称看过或听过。
- 新建工程、导入素材或定义可复用组件时读 [resources](references/resources.md)，在清单根级填写资源名称、用途、分类和真实引用，保留用户的文件夹及现有元数据。
- 分组见 [grouping](references/grouping.md)。默认按对象，按用户指定范围覆盖。局改先用 video_layers 的 summary、query 和分页定位，再用 video_edit_layers 传 revision 和 scope，video_proposal 可传 changesOnly:true。
- 要求可替换、独立调参、成组联动或不影响其他对象时读 [editability](references/editability.md)。将真实要求写成 `vidbricks-checks.json` 验收动作，区分模拟结果与实际画面效果。
