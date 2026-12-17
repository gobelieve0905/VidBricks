# VidBricks 工程

在 VidBricks 工程库中导入这个目录即可编辑。命令行可运行 `npm ci --ignore-scripts`，然后运行 `npm run studio`、`npm run check`、`npm run still` 或 `npm run render`。桌面应用共用内置运行环境。首次导出前在「插件与工具」中准备离线渲染，命令行可运行 `npx --no-install vidbricks prepare`。

- `remotion-agent-project.json` 声明合成、可编辑对象、组件版本及素材。入口和 Stage 指向工具的内置模块。
- `src/art.tsx` 注册工程专用的浏览器画面组件。示例 Ribbon 展示自定义字段。仅打开可信工程。绘制使用传入的帧、尺寸、内容和动画进度。
- `public` 保存图片、视频、声音和字体。工程内使用相对路径。
- `remotion-agent-refine.json` 保存精修差量。复制工程时保留两个 JSON、src 与 public。
- `exports` 为编辑器输出位置。交付前先保存，已有文件不会被覆盖。
