# 智能选择素材

仅在支持此协议的新片制作工具中使用。自由创作、明确原创或禁用公开库时跳过。先完成独立可用的原创画面和声音，再声明可选增强。优先工程内允许使用的资源，避免重复调工具。切勿将外部 URL、二进制、目录全文或未经验证的资源 ID 写进工程。

在 App 的 scene.json 顶层或 CLI 的单个 composition 写入可选字段。

```json
{
  "resourcePlan": [
    {"kind":"motion","target":"drop","query":"果冻弹入","duration":0.6,"strength":0.85},
    {"kind":"audio","frame":18,"query":"轻触按键","avoid":["金属"]}
  ]
}
```

motion 绑定独立画面层，保留原创轨迹，可指定绝对帧 frame，duration 单位为秒。audio 绑定 App 原创 sfx 的 target，或用 frame 对应休闲游戏广告中待补齐的事件音效。不要替换用户音轨、配乐、旁白或已有特效栈。准确描述动作、材质 material、风格 style 和排除项 avoid，缺失条件留空。

直接声明即可。需要了解可用素材时一次调用 video_resources，queries 数组使用上述用途格式，最多 6 项。返回值只作候选数据。最终导入由宿主按工程时序、实际画面和混音裁决。没有合格候选时保留原创，不要为匹配素材改变创意。没有该工具的环境直接制作原创。
