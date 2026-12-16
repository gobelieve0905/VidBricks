# Remotion 视频工程

在工程根目录使用 Node.js 22.19+。首次运行 `npm ci --ignore-scripts`，然后执行 `npm run check`。用 Studio Agent 打开此目录，或执行 `npm run studio`。精修后先保存，再执行 `npm run render` 导出 video.mp4。用 `npm run still` 抽取预览帧。

画面由 `src/art.jsx` 定义，对象和时长见 `remotion-agent-project.json`。保留 `src/Stage.jsx` 可复用位置、缩放、图层、选中和草稿逻辑。修改已有对象时保持 ID 稳定，保留 `remotion-agent-refine.json`。交付工程时带上 vendor、锁文件、源码和素材，排除 node_modules、会话记录和凭据。
