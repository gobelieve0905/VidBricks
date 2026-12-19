# 桌面工程库

**AI 决定如何创作，VidBricks 负责让创作成果能够被准确保存、渲染、选择和精细修改。最终审美决定权属于用户。**

产品名统一写作 `VidBricks`。安装包、应用文件、进程、快捷方式和插件展示名使用相同大小写。浏览器内的编辑界面称为「编辑器」。历史工程依赖名、插件 ID、系统偏好标识保留以兼容旧版。

macOS 和 Windows 使用相同的工程流程和中英文操作名称。界面基准为 `macos/Studio.swift` 的 `Home`，Windows 样式集中在 `windows/Theme.cs`。两个安装包共用 `macos/workspace.mjs` 和同一份 npm 发行包中的 VidBricks 编辑器、工程样板与插件。

## 按需查阅

仅打开本次涉及的主题。跨端改动同时核对 macOS 和 Windows。

- [桌面窗口与时间轴](docs/design/desktop.md) · 桌面布局、轨道、语言与验收
- [独立编辑器](docs/design/editor.md) · 画布、拖拽、关键帧、播放与导出
- [素材与文字编辑](docs/design/editing.md) · 图层、素材和文字属性
- [AI 创作与会话](docs/design/creation.md) · 提议、生成与版本
- [工程库与资源](docs/design/project-library.md) · 工程库、启动与资源复用
- [会话与素材管理](docs/design/session.md) · 会话、素材引用与单轨替换
