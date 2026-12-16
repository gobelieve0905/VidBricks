# Remotion 视频工程

在工程根目录使用 Node.js 22.19+。首次运行 `npm ci --ignore-scripts`，然后执行 `npm run check`。用 VidBricks 打开此目录，或执行 `npm run studio`。精修后先保存，再执行 `npm run render` 导出 video.mp4。用 `npm run still` 抽取预览帧。

画面由 `src/art.jsx` 定义，对象和时长见 `remotion-agent-project.json`。保留 `src/Stage.jsx` 可复用位置、缩放、图层、选中和草稿逻辑。修改已有对象时保持 ID 稳定，保留 `remotion-agent-refine.json`。交付工程时带上 vendor、锁文件、源码和素材，排除 node_modules、会话记录和凭据。

新合成保留 `animationVersion:1`。标题可配置 `"animation":{"exit":{"type":"scaleOut","duration":11}}`，由 Stage 处理退场。音效使用 AgentSfx 并设置 `"sync":"exit"` 跟随。自定义画面读取 `time` 和 `motion`。用 `npm run check -- --edits` 模拟剪辑，`npm run check -- --frames --layer scene:title` 单独抽帧检查标题。
