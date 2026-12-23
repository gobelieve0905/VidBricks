# VidBricks 资源描述

制作或整理工程时，把可检索名称、分类、用途和引用放在 `vidbricks-project.json` 根级的可选 `resources` 中。保持原文件路径、组件键、图层 ID、父组和音效锚点稳定。以前没有目录的工程可增量补充，编辑已有项目时合并新增记录，不覆盖用户整理的名称或文件夹。

```json
{
  "resources": {
    "version": 1,
    "folders": ["界面/按钮", "声音/交互"],
    "assets": {
      "ui/start.png": {"name":"开始按钮底图","folder":"界面/按钮","usage":"行动按钮的可替换底图","tags":["CTA","橙色"]},
      "sound/tap.wav": {"name":"按钮轻点","folder":"声音/交互","usage":"点击确认音","tags":["音效"]},
      "fx/rays.png": {"name":"光线纹理","folder":"特效","layers":["hero:glow"]}
    },
    "components": {
      "StartButton": {"name":"开始按钮","category":"交互控件","usage":"片尾引导点击","tags":["CTA"],"preview":"ui/start.png"},
      "Glitter": {"name":"闪光粒子","category":"特效","assets":["fx/rays.png"]}
    }
  }
}
```

示例仅说明结构。按工程实际内容替换键和值，勿声明不存在的素材。所有文件路径相对 `publicDir`，采用正斜杠，不填网址、绝对路径或上级目录。目录是虚拟路径，使用斜杠表达层级。名称、用途、类别与单个标签各 1–160 字符，标签和列表去重。

- `assets` 按实际文件路径索引。图片、视频、音效、BGM 和配音分别标明用途，结合原件判断。可替换媒体由图层的 `content.asset` 声明类型、默认路径与选项。使用次数按实际实例计算，不把候选项当引用。
- `components` 按图层的 `component` 键索引。采用易懂的功能名称，实例的区别写在各自图层的 `name`。可用 `preview` 指定一张真实的代表图片。不提供时编辑器尝试从实例取样。不要为每个实例建同名组件。
- 仅对绘制代码直接使用的固定素材，按实例在素材的 `layers` 填稳定图层 ID，或在组件的 `assets` 填所有实例共同依赖的路径。声明是定位线索，不会创建可替换槽。不要把可替换底图再登记为固定依赖，也不要因为预览图相同推断使用关系。
- 文件夹、收藏、组件类型和时间轴分组互相独立。调整目录不搬动文件，不改变对象分组。音效、BGM 的跟随关系仍用对象锚点定义。

验收时运行工程检查，核对所有路径和描述。抽查一个多实例组件和一个素材，验证名称或标签可检索、引用数对应实际使用、单实例替换不改变其他实例及关键帧。无法进入编辑器时说明尚未核对界面。

整理时保留已有的布尔字段 `favorite`。未指定文件夹的素材沿用物理目录，显式空字符串表示未分类。组件名称按用户语言写，稳定键保留原文。预览图使用工程中存在的图片，视频与音频不能直接作为预览图。多个合成共用一份目录，引用数与替换范围按当前合成计算。旧工程中尚未描述的绘制依赖要先核实再补录，不能仅凭引用数为零删除文件。

## 组件和效果的离线交换

有 `video_resources` 时传入 query 和 kind 搜索工程资源。工具仅返回摘要，按 offset 分页。工程清单的 `resources.portable` 为可复用快照数组。每项有 `hash`、`name` 和 `effect` 或 `part`。保留已有记录。导入 `.vbcomponent`、`.vbeffect`、`.vbpack` 后使用工程自己的 ID。先检索摘要，日常改稿只提供 ID 和实例参数。

- App 生成的 `scene.json` 可在普通对象上写 `"effects":[{"id":"效果ID","params":{"strength":1.2},"stagger":0.05}]`。每次重复递增 0.05 秒。内置图层组成的数据组件可写 `{"id":"cta","resourceId":"组件ID","pivot":[320,180]}`。必须选择相关素材。
- 如果组件摘要含 `anchors`，在 `resourceId` 同一对象中提供 `anchorBindings`。按实际 `slot` 逐项填写，例如 `"anchorBindings":{"anchor-1":"画面层ID","anchor-2":null}`。绑定目标须为时段重叠且有 `link` 的画面原层。`null` 表示独立声音。不要按名称推断关系。检查插入位置、目标移时和混音。
- 上述短 ID 语法由生成编译器展开。独立制作完整工程时，直接将效果定义作为 `objects[].effects` 的一个元素，保持定义和实例参数独立。秒数按对象入点计算，随机粒子固定种子，跨画幅优先用对象宽高比例。
- 新效果可使用版本 1 的受限表达式。例如下方效果让目标先放大再恢复。声明可复用效果时在 `resources.portable` 中加上唯一的 `hash` 和名称，将下方对象作为 `effect`。输出只计算数值，禁止访问网络、系统、DOM 或外部工程。

```json
{"id":"pulse-small","name":"轻微弹跳","version":"1.0.0","type":"program","duration":0.5,"delay":0,"loop":false,"strength":1,"cycles":1,"squash":0.2,"seed":17,"count":16,"color":"#ffcf47","program":{"scaleX":["add",1,["mul",0.1,["mul","strength",["sin",["mul","pi","p"]]]]],"scaleY":["add",1,["mul",0.1,["mul","strength",["sin",["mul","pi","p"]]]]]}}
```

输入变量为 p、t、width、height、pi、strength、cycles、squash。可用二元 add、sub、mul、div、min、max、pow 和一元 sin、cos、abs、sqrt、exp。输出可包含 x、y、scaleX、scaleY、rotate、opacity、glow、blur。以秒表示时间，以度表示角度，透明度为 0 到 1。
