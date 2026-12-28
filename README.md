<div align="center">

<img src="public/brand-mark.svg" width="76" alt="山河笔记标识">

# 山河笔记 · Shanhe Notes

**用 Markdown 写作，在自己的服务器上保存，在多台设备间同步。**

[![CI](https://github.com/xiincs/shanhe-notes/actions/workflows/ci.yml/badge.svg)](https://github.com/xiincs/shanhe-notes/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/xiincs/shanhe-notes?label=release&color=2563eb)](https://github.com/xiincs/shanhe-notes/releases/latest)
[![MIT](https://img.shields.io/badge/license-MIT-16835c)](LICENSE)
[![Go](https://img.shields.io/badge/Go-1.24%2B-007d9c?logo=go&logoColor=white)](server/go.mod)
[![React](https://img.shields.io/badge/React-19-20232a?logo=react)](package.json)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.9-3178c6?logo=typescript&logoColor=white)](tsconfig.json)

[快速体验](#本地预览) · [自部署](#在-linux-上独立部署) · [多端同步](#客户端和同步) · [版本说明](RELEASE.md) · [反馈问题](https://github.com/xiincs/shanhe-notes/issues)

</div>

![山河笔记 Windows 客户端，左侧是分层笔记本，右侧正在编辑带神经网络插图的复习笔记](docs/screenshots/editor.png)

山河笔记是一款可自部署的个人笔记应用。一个实例对应一位站长和一个笔记库。你可以在电脑上整理资料，出门用手机查阅，也可以把选中的文章公开给读者，供他们通过 RSS 订阅。

## 写作与整理

| 场景 | 用法 |
| --- | --- |
| 边写边读 | 在正文中直接编辑 Markdown，用 <kbd>Ctrl</kbd> + <kbd>/</kbd> 切换源码与即时排版。支持表格、代码块、KaTeX 公式和 Mermaid 图表。 |
| 折叠内容 | 选中文字后使用「插入折叠块」，或写入 `<details>` 和 `<summary>`。点击标题展开或收起，右键可编辑整段。`<details open>` 默认展开，导出 PDF 时会展开全部内容。 |
| 整理笔记 | 按笔记本和标签分类，按 <kbd>Ctrl</kbd> + <kbd>K</kbd> 搜索。输入 `[[笔记标题]]` 建立双向链接，在大纲中查找反向链接。 |
| 控制公开范围 | 新笔记默认私密。私密内容自动保存，公开笔记需手动保存。访客只读公开内容，RSS 地址为 `/feed.xml`。 |
| 分享单篇笔记 | 在站长库打开笔记，点「分享笔记」，设置可选密码和有效期，生成后点「复制链接」。目录用锁、地球、链接分别标记私密、公开和已分享。 |
| 保留矢量图 | 上传或从 ZIP 导入静态 SVG 会保留原文件。右键图片可另存为 SVG。包含脚本或事件处理器的文件会提示重新导出。 |
| 导出 PDF | 选择「导出 PDF」或按 <kbd>Ctrl</kbd> + <kbd>P</kbd>。有标题时自动生成可点击的目录，标题旁可返回目录。网页端如需保留矢量图和可选择的文字，使用「打印 / 矢量 PDF」并另存为 PDF。 |
| 迁移与备份 | 导入 Markdown 或 ZIP，导出笔记库。跨服务器迁移前，先同步设备上的待提交修改，再备份数据库。 |

每篇笔记同时保留一个只读分享链接，地址为 `/share/<随机令牌>`。读者可以查看最新保存的正文和图片。链接默认 7 天有效，也可选 1 天、30 天或永久。重新生成或停止分享后旧链接失效。私密笔记不会因分享进入公开列表或 RSS。公开笔记的原地址仍可直接访问，如需限制访问，请先将笔记设为私密并保存。

<details>
<summary><strong>查看大纲、反向链接与键盘快捷键</strong></summary>

![大纲侧栏展示当前笔记的章节与反向链接，正文包含快捷键和双链示例](docs/screenshots/outline.png)

</details>

## 选择使用方式

| 入口 | 存储位置 | 离线能力 |
| --- | --- | --- |
| 网页或 PWA 的 `/admin` | 自己的服务器 | 在线同步，断网期间仅保留会话草稿 |
| 浏览器的 `/local` | 当前浏览器 | 独立本机笔记库，不会自动上传 |
| Windows 或 Android 客户端 | 设备本地，配对后与服务器同步 | 可离线编辑，联网后自动同步，发生冲突时保留私密副本 |

首次体验只需 Go 和前端工具链。长期使用可按下方指南配置 HTTPS 和 MySQL。自部署使用站长口令，无需第三方账号或统一身份服务。

## 本地预览

安装 Go 1.24+、Node.js 24 和 pnpm 12.4.2。克隆仓库后执行以下命令。

~~~sh
git clone https://github.com/xiincs/shanhe-notes.git
cd shanhe-notes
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

## 常见问题

**为什么客户端没有下载包？** 本仓库发布源码。原生客户端的同步域名和 Android 白名单在构建时确定，请按上节为自己的站点构建。只需要在线同步时可直接使用浏览器或 PWA。

**为什么换设备后找不到笔记？** 先确认两端登录的是同一站点，且当前打开的是站长笔记库。若笔记写在 `/local` 或本机编辑器，点「打开知识库」登录或连接，再点「上传到知识库」。确认后会把当前笔记和引用的本机图片复制到在线「收件箱」，默认私密，同名自动编号。原文件仍在本机，后续编辑不会自动上传。批量迁移可用 ZIP 导出和导入。

**配对页提示未配置 STATE_DIRECTORY 怎么办？** 检查服务是否使用仓库中的 [systemd 模板](deploy/shanhe-notes.service)，或为 Go 进程指定独占、可写的授权目录。重启后重新生成配对码。

## 维护

新笔记使用随机数字 ID，已有 ID 和旧链接保留。升级前请备份数据库并同步更新服务端和网页资源。新服务首次启动时会添加分享字段并移除笔记表旧的自增属性。

- 使用有备份权限的独立账号运行 `mysqldump --single-transaction --hex-blob notes > notes.sql`，包含 notes_media 和 notes_meta。加密保存数据库、配置和签名库，定期在隔离环境演练恢复。可另从账号菜单导出 ZIP。丢失设备授权目录后需重新配对。
- 升级前备份并记录当前 tag。检出新 tag，重新构建后端、Web 和原生端。停止服务，成套替换程序与 dist，重启后检查迁移、登录、访客权限和同步。回滚时恢复上一版程序及配套客户端，必要时恢复对应数据库备份。
- 可选交互测试使用 Python、Playwright 和 Edge。在完成 Web 构建后执行 `python -m pip install playwright` 和 `python tests/interaction.py`。导航测试需保持构建和测试时的 VITE_ECOSYSTEM_URL 一致。脚本使用仓库示例和模拟接口。

需要验证完整部署时，可在隔离的 Windows 工作站上运行 `python tests/standalone.py`。先执行 `pnpm build`，安装 Python 3.10+、Playwright 和 Edge，并将 mysqld、nginx 和 openssl 加入 PATH。脚本在回环地址启动临时 MySQL、Nginx 和 Go 服务，用自签名证书验证口令登录、自动保存、访客权限、PWA、配对和离线冲突。它使用设备版前端模拟两种客户端来源，不需要现有数据库或真实账号。

## 参与项目

欢迎通过 [Issues](https://github.com/xiincs/shanhe-notes/issues) 提交复现步骤、系统版本和脱敏截图。提交代码前请运行 `pnpm test` 和 `pnpm build`。安全问题请使用 [私密漏洞报告](https://github.com/xiincs/shanhe-notes/security/advisories/new)。

参阅 [安全说明](SECURITY.md)、[第三方许可](THIRD_PARTY_NOTICES.md) 和 [版本说明](RELEASE.md)。
