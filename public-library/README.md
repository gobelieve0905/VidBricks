# VidBricks 公开组件库

站点 https://library.gobelievehub.top/ 使用腾讯云现有 Nginx 的独立回环站点和单独的 Cloudflare Tunnel。配置见 nginx.conf 和 tunnel.service，隧道凭据仅由本机及服务器保管。静态文件由 /srv/apps/vidbricks-library/site 指向当前发布目录。重新发布前检查磁盘和历史 release 目录，保留可回退版本。

在本目录用 Node 24 运行 `node build.mjs <新的输出目录>`。目录签名私钥位于维护者本机 ~/.local/share/vidbricks-library/catalog.pem，仓库内 catalog-public.txt 仅为公钥。发布须取得当次授权，再运行 `bash publish.sh`。公网验收用 `HEADLESS_SHELL=<独立无头浏览器路径> node check.mjs`。

当前收录四个基于 VidBricks 原生效果的自定义参数预设和四个本地合成的 WAV 音效。构建时在临时工程校验并导入，发布仅包含静态网页、目录、签名、公钥和媒体资源包。未引入外部素材或新增依赖。网站以悬停预览动效、点击试听音效、点击名称查看详情、下载后在母版导入为基本交互。首版以扁平目录和 URL 片段定位详情，编辑器后续接入时需固定公钥并校验目录与包摘要。
