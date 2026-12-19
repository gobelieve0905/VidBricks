# 公开组件库素材记录

2026-12-20 取得，网站公开展示、下载、VidBricks 工程使用和商业再分发。许可只覆盖对应条目，不改变编辑器和原有组件的许可。

- [Animate.css 3.7.2](https://registry.npmjs.org/animate.css/-/animate.css-3.7.2.tgz) 的 package/LICENSE 为 MIT，版权及条款见 animate-MIT.txt。压缩包 SHA-256 为 606904fadc821f5fd6c791ca03edda6159c45fb9fe920dfab635536571ac8fb7。仅核对该版本。motion.mjs 的 source 对应 package/source 下同名 CSS，来自 attention_seekers、fading_entrances、bouncing_entrances、rotating_entrances、zooming_entrances。按中心锚点、像素位移、时间与缓动适配为 VidBricks 关键帧，网站附许可全文，包内 effect.notice 保留全文，再分发保留版权与许可。
- Kenney [Interface Sounds](https://www.kenney.nl/assets/interface-sounds) 和 [Digital Audio](https://www.kenney.nl/assets/digital-audio) 作者站与两个压缩包的 License.txt 均标明 [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/)。压缩包 SHA-256 分别为 f2193d072726d6758a5f7871b2dcc54dcce0d5c35c6f0a62f92549b327c81232 和 24e6ce28b76a6d8c89cff4d331e0965ff5c3de8a73c612028e9d363cc64e4f06。选取音效，使用本机 FFmpeg 解码并转换为单声道 44100 Hz PCM，按峰值裁静音，限制峰值至 0.75，目标 RMS 上限 0.115，短淡入淡出后保存 16 位 WAV。audio.json 记录来源、原始和交付摘要。未引入解码程序、字体或其他第三方运行依赖。
