# 山河笔记

个人 Markdown 笔记库，支持双链、标签、公开阅读、RSS 和多设备同步。每个实例只有一位站长。朋友和其他自部署者共用同一发行版，各自运行服务和数据库，无需维护分支。项目代码使用 [MIT](LICENSE) 许可。

## 本地预览

安装 Go 1.24+、Node.js 24 和 pnpm 12.4.2。在仓库根目录执行以下命令。

~~~sh
pnpm install --frozen-lockfile
pnpm build
pnpm test
pnpm serve
~~~

在未设置生产环境变量时打开 http://127.0.0.1:4191/admin 。默认开发口令为 `shanhe-notes-dev`，可用 `NOTES_DEV_PASSWORD` 覆盖。仅允许回环监听，切勿代理到公网。内存模式重启复位。需要本地持久化时，改在 server 下运行 `go run . -local-data`，文件写入系统用户配置目录的 ShanheNotes 子目录。开发时另开终端执行 `pnpm dev`，访问 http://127.0.0.1:5191 。

## 在 Linux 上独立部署

以下以 Bash、systemd、Nginx 和本机 MySQL 为例。先把 notes.example.org 替换成自己的域名，配置 DNS、有效 TLS 证书和防火墙。仅向公网开放所需的 HTTP/HTTPS 端口。生产实例默认从空库开始。

### 1. 构建和安装

在 Linux 上检出选定发行标签，在仓库根目录运行。可以在同架构的构建机上完成构建，再把可执行文件和整个 dist 目录复制到服务器。

~~~sh
pnpm install --frozen-lockfile
export VITE_NOTES_SITE=https://notes.example.org
pnpm build
(cd server && go test ./... && go build -o ../shanhe-notes .)
sudo useradd --system --user-group --no-create-home --shell /usr/sbin/nologin shanhe-notes
sudo install -d /opt/shanhe-notes
sudo install -m 0755 shanhe-notes /opt/shanhe-notes/
sudo cp -R dist /opt/shanhe-notes/
~~~

### 2. 数据库

以数据库管理员身份创建专用库和账号。替换示例密码，建议使用随机十六进制字符串。启动时自动建表并幂等添加缺失字段。

~~~sql
CREATE DATABASE notes CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE USER 'notes'@'127.0.0.1' IDENTIFIED BY 'REPLACE_DB_PASSWORD';
GRANT SELECT, INSERT, UPDATE, DELETE, CREATE, ALTER, INDEX ON notes.* TO 'notes'@'127.0.0.1';
~~~

### 3. 站长口令与服务配置

用下列命令分别生成会话密钥和口令哈希。站长口令应独立、随机、足够长。命令从标准输入读取一行 UTF-8 口令，最多 512 字节。不要将口令作为命令参数。

~~~bash
openssl rand -hex 32
read -r -s -p 'Owner password: ' owner_password
echo
printf '%s\n' "$owner_password" | ./shanhe-notes -hash-password
unset owner_password
sudo install -m 0600 .env.example /etc/shanhe-notes.env
sudoedit /etc/shanhe-notes.env
~~~

把两行输出分别填入 NOTES_SESSION_SECRET 和 NOTES_OWNER_PASSWORD_HASH，再填写域名和数据库连接。Go 进程从环境读取配置，直接运行不会自动加载文件。下表中的默认值适用于未设置时。

| 变量 | 设置方法 |
|---|---|
| NOTES_AUTH | 自部署填 standalone。默认 sso。未提供 URL 且未选 standalone 时只允许回环开发模式 |
| NOTES_URL | 生产必填，完整 HTTPS 源，不带路径、参数或末尾斜线 |
| NOTES_MYSQL_DSN | 生产必填，见 [.env.example](.env.example) |
| NOTES_SESSION_SECRET | 生产必填，至少 32 字符。轮换后须重新登录和配对 |
| NOTES_OWNER_PASSWORD_HASH | standalone 必填，使用上述命令生成，无默认口令 |
| STATE_DIRECTORY | 设备授权目录，systemd 模板自动创建并设置。手动运行时需提供服务用户独占的 0700 目录，授权文件权限为 0600 |
| NOTES_CARD_NUMBER | sso 默认 001，standalone 和 local 默认 002。可带 No. 前缀，其他值启动失败。编号只用于展示 |
| NOTES_TITLE | RSS 标题，默认山河笔记 |
| NOTES_SSO_ISSUER | 仅 SSO 使用，建议显式填写 HTTPS 身份服务源。notes.example.org 默认推导为 https://sso.example.org |
| SSO_FLOW_KEY、NOTES_OWNER_SUBJECT | 仅 SSO 必填，分别为至少 32 字符的共享密钥和唯一站长主体 |

**已有 SSO 部署**可按样例切换为 sso，移除口令哈希，保留站点、存储、会话和身份配置。在身份服务登记回调 `/api/v1/auth/callback`。身份服务须兼容 `/api/internal/` 下的 flows、exchange、identity-status 和 profile 接口。仓库不包含身份服务。standalone 无需上述服务或共享密钥。

### 4. 启动和验证

~~~sh
sudo install -m 0644 deploy/shanhe-notes.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now shanhe-notes
sudo systemctl status shanhe-notes
sudo install -m 0644 deploy/nginx.conf /etc/nginx/conf.d/shanhe-notes.conf
sudoedit /etc/nginx/conf.d/shanhe-notes.conf
sudo nginx -t && sudo systemctl reload nginx
~~~

替换 Nginx 模板中的域名和证书路径后再检查配置。反向代理须覆盖 X-Real-IP，透传 Origin、Authorization、If-Match 和 OPTIONS。API 和媒体不可缓存。反代允许 10 MiB 请求，应用限制单张图片 8 MiB。排错使用 `sudo journalctl -u shanhe-notes -n 50`，分享日志前去除敏感信息。

在两个浏览器分别打开 /admin 登录。新建私密笔记并等待保存，在另一个浏览器刷新核对。用无痕窗口确认详情和私密媒体返回 404，/feed.xml 不含私密内容。公开前检查正文中的外链与图片。

## 客户端和同步

- 浏览器和安装为 PWA 的网页共用服务器数据。在线保存后可跨设备读取。离线只保留会话草稿，断网打开 / 会转到 /local 本机库。本机库不会自动上传或合并。
- Windows 和 Android 客户端支持离线队列。在网页 /admin 登录后，从账号菜单进入「连接客户端」，生成 3 分钟有效的一次性码，在客户端输入。授权有效期为 90 天。联网后自动同步，版本冲突会保留私密副本。卸载、退出或切换实例前请先同步并导出备份。
- Web 构建未设 VITE_NOTES_SITE 时使用本站源并提示。原生构建必须指定目标 HTTPS 源。VITE_NOTES_TITLE 设置页面和 PWA 名称，VITE_NOTES_HOME 设置下载页主页链接，VITE_ECOSYSTEM_URL 指向受信任的导航 JSON，后两项默认隐藏。可选 VITE_NOTES_DIRECT 仅用于 Windows 直连同一个可信服务，会接收设备凭据。所有 VITE_ 变量对外可见，禁止填写密钥。

### 自建原生端

在 Windows x64 安装 PowerShell 7、.NET Framework 4.8、NSIS 3、WebView2 Runtime、JDK 21、Android SDK Platform 35 和 Build Tools 35。将 Microsoft.Web.WebView2 NuGet 包解压到 WebView 目录，保留 lib/net462 和 runtimes/win-x64。先安装前端依赖，再运行以下示例。

~~~powershell
$env:VITE_NOTES_SITE = 'https://notes.example.org'
pwsh -File native/build.ps1 -MakeNsis 'C:\Program Files (x86)\NSIS\makensis.exe' -WebView 'C:\Tools\webview' -AndroidJar "$env:ANDROID_HOME\platforms\android-35\android.jar" -BuildTools "$env:ANDROID_HOME\build-tools\35.0.0"
~~~

加 -WindowsOnly 可跳过 Android。默认使用本机调试签名，仅用于测试。正式 APK 用 -Keystore 指定自有签名库并在环境中提供 SHANHE_STORE_PASS，妥善备份签名库。把需要分发的安装包放入服务的 dist-native 目录，无安装包时 /download 显示暂未发布。不要将同一客户端数据目录用于不同站点。

## 维护

- 使用有备份权限的独立账号运行 `mysqldump --single-transaction --hex-blob notes > notes.sql`，包含 notes_media 和 notes_meta。加密保存数据库、配置和签名库，定期在隔离环境演练恢复。可另从账号菜单导出 ZIP。丢失设备授权目录后需重新配对。
- 升级前备份并记录当前 tag。检出新 tag，重新构建后端、Web 和原生端。停止服务，成套替换程序与 dist，重启后检查迁移、登录、访客权限和同步。回滚时恢复上一版程序及配套客户端，必要时恢复对应数据库备份。
- 可选交互测试使用 Python、Playwright 和 Edge。在完成 Web 构建后执行 `python -m pip install playwright` 和 `python tests/interaction.py`。导航测试需保持构建和测试时的 VITE_ECOSYSTEM_URL 一致。脚本使用仓库示例和模拟接口。

参阅 [安全说明](SECURITY.md)、[第三方许可](THIRD_PARTY_NOTICES.md) 和 [版本说明](RELEASE.md)。
