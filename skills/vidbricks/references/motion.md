## 选择分层等级

接受等级或自然语言。默认 L1，用户想选时简列四档。分层只控制编辑粒度，保持画质和动画要求。

- L0 极速成片。整段用一个场景组件，保留至少一个稳定可缩放的画面层。
- L1 轻量分层。分开背景、主体、关键文案和独立音轨，纹理阴影随主体。
- L2 标准分层。物件、文字块、特效组和音轨分别控制出入场和节奏。
- L3 精细分层。嵌套部件可独立移动、替换、调时和复制。粒子仍按组绘制。

局部可升降级，按对象、所属组、镜头、全片依次取最近设置。“全片 L1，第二镜头 L0，其中杯子 L3”只细拆第二镜头的杯子。明确要单改的对象始终独立，例如蒸汽要能单独调速，就给它独立 ID 和速度参数。合成素材先核实能否分离。

## 可编辑动画

新合成保留 `animationVersion:1`。默认用 `timeMode:"adaptive"`，以 `animation:{"enter":{"type":"fadeIn","duration":8},"exit":{"type":"scaleOut","duration":11}}` 声明整层入退场，运行时自动应用。不在组件里重复缩放、淡出或根据原始 to 隐藏。可改为 scaleIn、fadeOut。完整动作选 stretch，周期动作选 loop，定格选 hold，源视频选 source，自定义绘制选 custom。持续展示的标题、横幅标记 `verifyVisible:true`。有意留白的粒子层用 false。

画面读取映射后的 `time`，自定义进度读取 `motion.localFrame/duration/progress/remaining/enterProgress/exitProgress`。勿用全局帧或硬编码帧控制整层显隐。组与同长子层共享时间，独立短层保留原有边界。旧工程保留原接口，升级须在副本中进行。详查 layers。

## 声音跟随对象

各档保留独立可调的音轨。对象和所属音轨使用相同的 `parentId` 与 `link`，音轨设 `audio:true, related:true, anchor:对象ID`。动作声用 `AgentSfx`，每次触发一层。`sync` 选 action（动作帧）、start（入点）、exit（退场开始）或 end（末尾对齐）。事件偏移只由 action 处理一次。

按对象分组时，BGM 用 `Music` 随主体入点和时段，`sync:"start"`。同一配乐跨镜头用同一音源和连续的 `trimBefore`，每段只绑定一个所属对象，避免叠音。明确要求全片独立配乐时才保留一条无锚点的全局 BGM。旁白按所属对象或镜头绑定且不循环。仅有混音成品时说明无法独立绑定的部分。验收移时、裁剪、隐藏、独显和完整复制，核对动作声与 BGM 都跟随，其他对象不受影响。
