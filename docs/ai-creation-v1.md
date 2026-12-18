# 制作视频的复用范围与对象轨道

## 使用范围

App 的「制作视频」编程 Agent 默认智能复用。直接在要求中写「自由创作」「沿用旧玩法」或「基于已有工程」可切换范围。可以单独点名要用的效果或选择必用素材。后续消息可修订禁止项或范围。修改进行中的任务时，先废弃旧副本，再按更新后的要求重新制作。精修、咨询、翻译和素材整理无需选择创作策略。

自由创作不自动推荐已有组件或效果。智能复用可查询数据效果和标注为 component、algorithm、effect、generic 的独立数据资源。未知分类的旧组件默认跳过，可明确点名。基于已有玩法允许查询工程内已有玩法资源。基于已有工程同时开放原工程结构和源码。引用的依赖缺失、出现循环或与禁止项冲突时停止复用。分类只用于筛选，不能赋予执行脚本的权限。

外部制作 Skill 遵守相同的创作原则，通过原有工程清单、组件和精修协议交付。以下 scene.json 仅用于 App 制作 Agent 的临时工作区。分镜模式沿用原有分镜接口。

## 集中计算的输出

可从自定义逻辑生成 simulation。已有 objects、parts、repeat、keys、motion 和独立绘制组件继续有效。以下例子在第 30 帧把两条来源轨道交接给一个新对象，合成至少需要 31 帧。

```json
{
  "name": "双点汇合",
  "objects": [
    {"id":"left","kind":"ellipse","size":[32,32],"to":30},
    {"id":"right","kind":"ellipse","size":[32,32],"to":30},
    {"id":"joined","kind":"ellipse","size":[48,48],"from":30}
  ],
  "simulation": {
    "unit":"frame",
    "objects":[
      {"id":"left","states":[{"f":0,"position":[100,180]},{"f":29,"position":[320,180]}]},
      {"id":"right","states":[{"f":0,"position":[540,180]},{"f":29,"position":[320,180]}]},
      {"id":"joined","states":[{"f":30,"position":[320,180],"offset":[0,-2]}]}
    ],
    "events":[{"id":"join","f":30,"sources":["left","right"],"result":"joined","targets":[]}]
  }
}
```

- 每个模拟对象对应已有的独立画面层或组。ID 稳定且唯一。状态使用递增的绝对整数帧，范围为 `[from,to)`。position 是合成像素坐标，offset 是可选的视觉偏移，默认零。状态可使用原生 scale、opacity 和 ease。不要对同一轨道再设 repeat、keys 或 motion。
- 来源可以在交接帧结束。result 为可选的新对象，targets 为同步启动的效果层或音轨。它们的 from 要与事件 f 一致。事件来源保存在合成 timing.events。分轨结果可用原生编辑器修改。重新生成可能覆盖手改或锁定内容时会停止，当前版本不做属性级合并。
- 确切指名单个 ID 的局部请求可以返回 `{"delta":{"id":"left","changes":{"size":[36,36]}}}`。宿主先合并目标差量，再对整个场景验收。
- 诊断中的 shot、object、frame 分别表示镜头、对象 ID 和帧，无法定位时为 null。code、reason 和 fix 提供错误类别、原因和修复建议。图层抽检无法替代逐帧人工审片。

## 本地数据与用量

工程的 .vidbricks/analysis 保存通过校验的分析摘要，按文件内容、分析选项与协议版本失效。参考视频再次使用时仍保留用户指定的画面附件。工程会话和恢复检查点沿用原有本地记录。metrics 只保存计数和耗时，缺失用量为 null。promptBytes 是宿主提示的 UTF-8 字节数，不含 Pi 系统提示、工具往返和附件，不能换算为实际账单。真实模型调用会使用当前账号的额度。
