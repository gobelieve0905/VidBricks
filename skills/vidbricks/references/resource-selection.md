# 智能选择素材

用于支持此协议的 Studio 场景。分别尊重画面和声音的授权。从零开始不排除复用。用户要求某类内容原创时跳过该类复用。仅限工程或离线时只查获准的工程资源。先完成独立可用的原创画面和声音，再声明可选增强。优先工程内允许使用的资源，避免重复调工具。切勿将外部 URL、二进制、目录全文或未经验证的资源 ID 写进工程。

在 Studio 形式的 scene.json 顶层写入可选字段，每批最多 6 项。局部精修仍按用户授权使用 studio_preview。

```json
{
  "resourcePlan": [
    {"kind":"motion","target":"drop","query":"果冻弹入","duration":0.6,"strength":0.85},
    {"kind":"audio","frame":18,"query":"轻触按键","avoid":["金属"]}
  ]
}
```

motion 绑定独立画面层，保留原创轨迹，可指定绝对帧 frame，duration 单位为秒。audio 绑定 App 原创 sfx 的 target，或用 frame 对应休闲游戏广告中待补齐的事件音效。不要替换用户音轨、配乐、旁白或已有特效栈。准确描述动作、材质 material、风格 style 和排除项 avoid，缺失条件留空。

可直接交用途，也可先调 video_resources({queries:[...]})，按原顺序读取 results。要选定某一项，把对应结果原样放进该用途的 candidate。目录版本变更时重新查询。用户要求必须采用时写 required=true，失败后说明原因，不换用其他资源。不要把候选或「待试听」当成采用结果。

在写入回执的 resourceTrials 中核对目标、来源和试用帧。original 表示保留原作，reason 说明原因。project 和 public 表示资源进入了可编辑的提案，应用和保存仍由当前入口决定。未通过试用时可继续自行编程、绘制或制作声音。没有该工具的环境可直接原创。
