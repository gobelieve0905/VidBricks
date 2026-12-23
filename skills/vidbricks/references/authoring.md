## 各入口共用的 scene.json

用 video_write、video_stage_file 或 video_compute 制作时，从顶层 objects 开始。每层按需要指定独立 id、kind 或 component、位置、大小、父组 parentId 和动画。普通媒体层填素材库精确 path。无需用隐藏图层证明看过参考视频。使用 video_pick、video_frames 或工作区 capture 查看原件即可。

```json
{"objects":[{"id":"card","kind":"rectangle","size":[120,165],"pivot":[400,650],"props":{"tint":"#386CCE","radius":16},"keys":[{"f":0,"y":0},{"f":18,"y":-60}]},{"id":"letter","kind":"text","text":"A","color":"#FFFFFF","fontSize":52,"pivot":[400,650],"size":[90,100],"keys":[{"f":0,"y":0},{"f":18,"y":-60}]}]}
```

时间按帧计，[from,to) 左闭右开。关键帧 f 是合成帧号，x 和 y 为相对 pivot 的位移，scale 为 0–400%，opacity 与音量 volume 为 0–100%，1 代表 1%。x/y 允许 ±4096 像素。矩形和椭圆的 props.tint 设填色，props.stroke 设 #RRGGBB 描边颜色（默认白色），props.strokeWidth 设向内描边宽度（0–4096 像素，默认 0），不改变 size 和 pivot。文字可直接填 fontSize、fontWeight、textAlign。参考原件和成片素材由创作需求决定。自绘组件写入 drawings/，在场景的 components 中声明。完整规格由任务提供。用 video_verify 检查实际合成。

## 直接维护原生工程文件时的格式

优先还原用户指定的可见关系。区分要保留的玩法、要替换的美术和需直接使用的 SKU。用自主选取的画面对照原件、参考和当前合成。素材名与图层名不证明轮廓、字形、遮挡或交互正确。原件外形不合时可按需裁切、组合、自绘或创建自定义组件，保留要求的可编辑粒度。比较关键动作前后和结尾，报告有帧号证据的偏差及尚未验证的内容。


以下清单规则适用于原生工程。编辑器、CLI、工程和窗口的制作工具都支持 scene.json 和 drawings/，宿主编译清单。工程 MCP 可暂存 `vidbricks-project.json`。entry 和 layerEntry 是工具维护的固定入口，保留两个字段。duration 是总帧数，objects 从后向前绘制。id 全工程唯一且稳定，pivot 为画幅内中心，size 为原宽高，默认铺满画幅。from、to 左闭右开。父组用 group:true，子层用 parentId。

```json
{"runtimeVersion":1,"positionVersion":2,"contentVersion":1,"entry":"src/index.tsx","componentVersions":{"Title":1},"compositions":[{"id":"LayeredScene","layerVersion":1,"animationVersion":1,"layerEntry":"src/Stage.tsx","width":1080,"height":1920,"fps":30,"duration":150,"objects":[{"id":"title","name":"标题","component":"Title","pivot":[540,480],"size":[960,160],"scalable":true,"content":{"text":"晨光","color":"#FFDB85"}}]}]}
```

- 内置组件版本均为 1。Title 需要 content.text 和 color。Tile、Disc、Group、Platform 在 props.tint 接收色值。Artwork、Video、Music、AgentSfx 用 content.asset，指定 kind（image、video 或 audio）、default 和 options（每项有 path 与 name）。音频用 audio:true。视频和配乐在 props 中声明 trimBefore，按源帧计。Video.volume 为 0 到 100，Music.loop 为布尔值。
- 内置 Title 默认使用 28 像素粗体。给每行至少预留 40 像素高度，也可显式填写 `typography: {basis: 原文, style: {fontSize: 18, lineHeight: 1.25}, runs: []}` 并按换行后的实际行数预留空间。检查小字和长译文是否完整可读。新生成工程会在浏览器中测量默认标题并尝试适配，显式排版和受保护样式需要单独处理。
- 自定义组件在 `components` 数组声明 name、version、props 与 content，登记 componentVersions。按需新建 `src/art.tsx`，从同目录子模块导入，默认导出名称到绘制函数的映射，设置 art 为该路径。组件接收 time、frame、fps、motion、props、width、height、text、color、assetUrl。用传入的 assetUrl 和本地资源，不访问网络、文件系统、时钟或随机数。只引用 React 和 src 内相对模块。勿替换内置组件。
- 更新已有模拟场景时只改用户明确要求的对象和字段。明确重排一次事件时可增减来源，复核未参与对象去向、结果、时间、效果及音轨，不能据此修改永久规则。未指定的关系保持不变。检查 trackIds 和 trackState，保留已独立对象、属性覆盖和调速基线。遇到锁定、删除、改绑或版本冲突时列出受影响 ID 并保留原结果。动态形变和纹理保留独立可调组件。外部制作交付原生轨道，各端的 scene.json 表达式在制作工作区编译后交付。
- 只生成必要字段，不能把代码写进 JSON。保留精修文件的 positions、landings，其余差量按需保留。通过 video_guide 按需读取 transform、timing、content、layers。独立 ZIP 的文档位于 references。

## 自绘动效与验收

- TSX 用清单的 art 入口，共用场景用 drawings/art.tsx。组件声明与默认导出的键一致。每个实例在 objects 记录 id、component、pivot、size 和初始 props。声明如 `radius: {type:"number", label:"半径", default:12, range:[1,60], editable:true}`，实例设 `props:{radius:12}`，绘制使用 `r={props.radius}`。SVG 定义和引用以 layerId 区分实例。frame 是合成帧，time 是映射后的源帧，可能从非零值开始。图层从入场到当前经过的帧数用 motion.localFrame，秒数用 motion.localFrame/fps。短时特效用 Math.min(1,motion.localFrame/props.life)，整层进度用 motion.progress。Canvas 取 row.motion。
- Canvas 在组件声明设 `renderer:"canvas"`。绘制函数接收 `{frame,fps,width,height,layers,assetUrl,signal}`，返回 `{draw(canvas),bounds,hitAreas}`，可异步准备，draw 同步。遍历本次传入的 layers，每项直接读 row、props、time。按 row.tr.pivot、row.tr.scale、row.alpha 逐实例绘制，逐项 save/restore，勿再遍历原工程补回隐藏层。按 row.id 返回画布坐标的 bounds，矩形含 left、top、width、height，无画面用 null，离散区域另用 hitAreas 数组。缓存键涵盖时间、实例、变换和参数。详细签名见 video_guide 的 component、canvas。
- 同一绑定可在同一实例内重复绘制，例如纹理平铺。需要分别移动或替换的元素保留独立实例和绑定，即使使用相同原件。
- 对每个可调字段分别改变一个值，同一帧核对实际结果，再恢复原值。条件字段用 checks 指明生效帧。测试独显、隐藏、位移、遮挡和同组件的另一个实例，禁止把固定值或仅改元数据的字段标为可用。

## 增量工具

场景 keys 可同时给出位移、缩放、透明度和 rotate 角度。角度编译为独立旋转效果，按绝对帧和 ease 插值，首尾延续最近角度。同一层只用一种角度来源。原生合成之后修改对应的 effects 轨道。

同一主体的多个可编辑层可设置相同的 editGroup 标识，保持原有遮挡顺序。多个独立实例请用不同标识。需要继承变换时使用 parentId 指向组。音效跟随保留 link 与 anchor。画布选整体，时间轴可单选或解除关联。

任务 CLI 在工具名前加 --files 得到按请求顺序排列的媒体文件、帧和版本，--collect 自动续页。外部取帧后可向 video_verify.references 提交数组，每项填写 path、revision（源文件 SHA256），以及 frames、composition、motion、rhythm。文字观察为自述。需要核实像素时提供 nativeFrames 数组，每项填写 frame、rgbaSha256（解码后原始 RGBA 字节的 SHA256），可选 fps、crop。无需重写场景。用 section 选择 summary、coverage、referenceEvidence、validation、delivery 或 quality。抽样引用仅说明所列帧，未覆盖区间和人工判断需另行核对。

如需记录广告创意的视觉复核，可使用 video_verify 的 revision 和当前版本的真实画面。选帧和复查次数由创作者决定。可选的 review 报告包含 revision、pass、issues 和 evidence。evidence 的 gameplay、art、motion、creative 分别给出 frames、finding、pass。玩法与运动至少对照两个不同时间，证据不足填 null。自主补看 video_pick 或 video_frames 的整帧。缺少验收证据的项目须明确标为待核对。

用 video_task 查看当前任务或合成，section 选 evidence 查已读帧和声音测量，video_image 另取编号附件或已绑定参考。video_context({id:"sku",fields:["keys"],from:90,to:151}) 读取相关轨道。用 video_task({section:"history"}) 补读续改分支、instruction 补读本轮原文。长文本用 page 翻页。

video_append 支持逐批追加有独立 id 的对象。工程和窗口可直接传原生层，或传 kind 为 rectangle、ellipse、text、group、image、video、audio 的对象，由同一图层编译器展开。video_patch 按 patches:[{id,changes}] 修改，keys 替换整轨，keyEdits 更新已有帧。工程原生层使用 pivot、keys、props、content 等实际字段。避免用整个合成替换局改。

video_resources 返回 source 为 registered 的组件时，用 component 字段并参考 props 与 content 的声明。可移植资源则使用 resourceId。查询工程组件和效果不要求启用公开库。首次写入前 drawings 为空，可直接创建文件。

video_context 可一次请求 keys、from、to 和 motion 等字段，当前层没有的字段返回 null。若写入回执有 diagnostics，按帧号查实际轨道。绝对帧严格递增，冲突时根据动作选择时刻，用 video_patch 的 changes.keys 明确替换。按需用 `row.keys.toSorted((a,b)=>a.f-b.f)` 检查顺序，排序保留重复帧。运动公式中的 f、t、time 属于逐帧时钟，在 video_compute 中写成字符串，例如 `{motion:{opacity:"50+50*sin(f/12)"}}`。

video_compute 的 mode 可为 inspect、append、patch、replace，expression 为返回 JSON 的数据表达式，支持数组 concat、Array.from、返回副本的 sort 与 reverse、局部箭头函数，例如 `((cells)=>{const first=cells[0];return [first].concat(cells.slice(1))})([[120,820],[288,820]])`。只绑定数据，不能执行系统代码。例如 scene.objects.filter(o=>o.role=="sku").map(o=>o.id)，可用 Math.sin、Math.max(...数组)、??、map、filter、reduce 和对象展开。先 inspect 验证结果，写操作沿用当前 revision。需要更多绘制逻辑时在 App 用 drawings 模块，工程 MCP 用暂存的项目源文件。窗口写入限已注册组件。

App 中自行编排声音时可用 soundtrack:"authored" 保持原音轨，要求自动补声时可用 "auto"。按用户规定的静音时段、节拍和次数核对导出混音。
