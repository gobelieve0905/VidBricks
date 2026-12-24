# VidBricks 独立编辑器音视频试用

支持 Apple 芯片 Mac 和 Windows x64。从仓库根目录运行，使用 Node.js 22.19+。先通过工程库「插件与工具 → 准备离线渲染」或 `node bin.mjs prepare` 安装独立工具。可用 VIDBRICKS_SHELL 指定本机的 chrome-headless-shell。离线压缩包及固定版本见[桌面说明](../README.md#桌面版)。

macOS 使用 AVFoundation 写入并检查 H.264 / AAC，源码构建需要 Swift 编译器，桌面版已内置编码助手。Windows 通过单独准备并核对的 FFmpeg 9.1 编码，使用 ffprobe 解码验证帧数、音轨、色彩空间和时长。生成测试素材和独立复验的脚本还需要在测试环境 PATH 中提供 ffmpeg 和 ffprobe。

## 试听与导出

以下命令会在 qa 下创建一份带视频、配乐和音效的独立工程。每次使用新目录，避免覆盖已有素材。

```sh
mkdir -p qa
project=$(mktemp -d "$PWD/qa/tide-XXXXXX")
node runtime/test/media-demo.mjs "$project"
node runtime/editor.mjs "$project"
```

打开终端显示的本机地址。按空格试听，点击「海面 · 视频与原声」调节原声音量。配乐每四秒循环，最后一秒有标题退场双音。右上角可选择导出 MP4 或当前帧 PNG，结果保存在工程的 exports 目录。导出读取上次保存的完整合成。试听读取当前草稿和独显范围。

CLI 的参数依次是目标文件、合成 ID、帧号和工程目录。合成用 `-` 表示默认合成，帧号用 `-` 表示整段 MP4。PNG 帧号从 0 开始。Ctrl+C 请求取消。指定已存在的文件时会拒绝写入。

```sh
node runtime/host.mjs export "$project/tide.mp4" Tide - "$project"
node runtime/host.mjs export "$project/tide.png" Tide 120 "$project"
```

## 工程字段

- 组件版本表中按需声明 Video、Music、AgentSfx，版本均为 1。素材放入 public，通过 content.asset 的 default 和 options 注册。只有写入源图层 props 的字段才会开放编辑。
- Video 的 `props.volume` 为 0–100，默认 100。显式声明 `props.trimBefore` 后，按相对于图层 from 的源帧加上该偏移定位音画。未声明时保持已有工程的绝对源帧定位。使用等比变速时原声音高随速度变化。保持末帧时不会重复播放最后一帧的声音。
- Music 设置 `audio: true`、from 和 to，可声明 `props.loop` 与 `props.trimBefore`。音量和音量关键帧沿用音频层的 opacity。关闭循环后，素材播完的剩余区间静音。
- AgentSfx 沿用 anchor、link、related 和 sync。动作、入点、退场和末尾对齐都从同一图层时钟求值。时间区间左闭右开。
- 试听和导出共用 48 kHz 双声道混音。每份素材取首条音轨。视频允许没有音轨，音频素材解码失败会报错。首次播放或修改草稿后会预先混合整段音频。解码缓存和混音缓冲各限 256 MiB，适合短片。目标文件系统需支持硬链接以防覆盖。进程异常退出后，再次导出到同一目录会清理已识别的残留任务并重新渲染。

## 自动验收

`npm --prefix runtime run verify:media` 在临时目录离线安装锁定依赖，验证三组绑定音效、视频变速、混音、浏览器播放与草稿隔离、PNG 和 MP4、取消、模拟磁盘写满、进程异常退出、重试和 60 秒连续导出。需要 npm 缓存完整。样片、截图及 JSON 记录保存在 qa/vidbricks-p3 下。异常测试会刻意中断帧输入，终端会打印一次 Truncated RGBA frame。

运行 `npm --prefix runtime test` 验证类型与单元测试，`npm --prefix runtime run verify:runtime` 和 `npm --prefix runtime run verify:editor` 分别复验独立运行时与编辑器。

## 导出时复用静态画面

使用内置组件的工程会自动检查相邻帧。画面结构、文字、样式和素材相同，且没有视频、动画或无法确认静态的图片时，可以复用上一次截图。每一帧仍会完成时间轴求值、素材就绪检查和编码。自定义画面组件不使用这项推断。

Canvas 组件的绘制计划可在完整的 `draw(canvas)` 之外提供 `staticBase`。适合底层绘制开销大、前景持续变化的合成。

```js
return {
  draw(canvas) {
    drawBackground(canvas.getContext('2d'));
    drawForeground(canvas.getContext('2d'), frame);
  },
  staticBase: {
    key: JSON.stringify([imageId, x, y, scale]),
    draw(canvas) {
      drawBackground(canvas.getContext('2d'));
    },
    overlay(canvas, restore) {
      const ctx = canvas.getContext('2d');
      restore(ctx);
      drawForeground(ctx, frame);
    }
  }
};
```

底层必须完全不透明，绘制前后要恢复上下文状态。键需包含影响底层像素的全部输入，包括素材版本、变换、样式和图层顺序。无法保证时请省略 `staticBase`。前景每帧都要重绘，且应在任何清屏操作后、绘制前景前调用一次 `restore(ctx)`。缓存用于导出和原尺寸的播放、拖动预览，保存在当前画布的内存中，不写入工程。如果能保证调用 `restore(ctx)` 时上下文没有裁切，可在 `staticBase` 上声明 `unclipped: true`，允许交互预览在验证像素一致后使用原生纹理复制。暂停、精确定位和缩小预览仍执行完整绘制。
