# VidBricks 公开组件库

站点 https://vidbrickslibrary.gobelievehub.top/ 使用腾讯云现有 Nginx 的独立回环站点和单独的 Cloudflare Tunnel。配置见 nginx.conf 和 tunnel.service，隧道凭据仅由本机及服务器保管。静态文件由 /srv/apps/vidbricks-library/site 指向当前发布目录。重新发布前检查磁盘和历史 release 目录，保留可回退版本。

在本目录用 Node 24 运行 `node build.mjs <新的输出目录>`。目录签名私钥位于维护者本机 ~/.local/share/vidbricks-library/catalog.pem，仓库内 catalog-public.txt 仅为公钥。发布须取得当次授权，再运行 `bash publish.sh`。公网验收用 `HEADLESS_SHELL=<独立无头浏览器路径> node check.mjs`。

当前收录四个基于 VidBricks 原生效果的自定义参数预设和四个本地合成的 WAV 音效。构建时在临时工程校验并导入，发布仅包含静态网页、目录、签名、公钥和媒体资源包。未引入外部素材或新增依赖。网站以悬停预览动效、点击试听音效、点击名称查看详情、下载后在母版导入为基本交互。首版以扁平目录和 URL 片段定位详情，编辑器后续接入时需固定公钥并校验目录与包摘要。

旧地址 library.gobelievehub.top 的首页跳转至新域名。保留旧域名的目录、签名和资源文件直连，兼容拒绝重定向的旧编辑器。

## 投稿与人工审核

网页右上角和编辑器在线库均有上传入口。构建时将 runtime/src/editor/submission.mjs 复制到站点，两个入口共用手动确认表单。编辑器导出成功后也可直接提交本次导出的包。仅上传选定文件及填写的公开资料，不自动发送工程。操作前需检查文件内的媒体、字体和其他依赖。

服务由服务器上的 vidbricks-submissions.service 启动，Nginx 将 POST /api/v1/submissions 转发到回环端口 18789。脚本位于 /opt/vidbricks-library/，私有目录 /var/lib/vidbricks-submissions 由 systemd 管理，与静态发布目录相互独立。普通网站发布只更新网页，不更新 Python、systemd 或 Nginx 配置。队列按文件摘要去重，最多 2000 条、合计 512 MiB，另保留 10 GiB 主机余量。每个包最多 10 MiB，解压后最多 16 MiB。原始 WAV 限 60 秒以内的单声道或双声道 PCM。拒绝自定义绘制源码。没有公开的投稿列表、下载或管理接口。

维护者在服务器上使用私有工作目录，运行以下命令。导出和移除都需要使用列表中核对过的编号。

~~~sh
umask 077
sudo python3 -I -B /opt/vidbricks-library/review.py list
sudo python3 -I -B /opt/vidbricks-library/review.py export "$ticket"
sudo python3 -I -B /opt/vidbricks-library/review.py remove "$ticket" --digest "$digest"
~~~

收到编号只代表入队。提交信息由投稿人填写，未经验证。离线复核文件与权利链，不执行投稿代码，不自动访问来源链接。按 docs/commercial-review.md 核实修改、预览、商用、原件再分发及依赖许可，保留声明。在隔离样板中检查后，按现有 collection 格式整理支持的类型，通过 build.mjs 验证，获发布授权后再签名发布。审核不通过或已完成处理的条目按编号与摘要移出队列。未支持的复合组件可以收件，但需要补齐预览与客户端能力才能上架。

本地检查使用 python3 -B public-library/test_submissions.py 和设置 VIDBRICKS_SHELL 后的 node runtime/test/verify-submission.mjs，后者仅模拟提交，不发送真实投稿。
