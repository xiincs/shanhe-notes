# 第三方资源与许可

项目的 MIT 许可只覆盖项目有权许可的内容。第三方组件保留其各自许可与版权。

| 内容 | 许可与来源 |
|---|---|
| DM Sans、JetBrains Mono | 由 Fontsource 打包。保留 [DM Sans OFL](public/licenses/dm-sans.txt) 和 [JetBrains Mono OFL](public/licenses/jetbrains-mono.txt) |
| React、CodeMirror、KaTeX、Mermaid、jsPDF 等 | 版本由 pnpm-lock.yaml 固定。Web 和设备构建生成 licenses/dependencies.md，分发时随构建目录保留 |
| Go MySQL Driver | [MPL 2.0 和源码](https://github.com/go-sql-driver/mysql/tree/v1.9.3)，未修改 |
| edwards25519 | [BSD 3-Clause](https://github.com/FiloSottile/edwards25519/tree/v1.1.0)，未修改 |
| Windows WebView2 | 使用自备的 Microsoft.Web.WebView2 NuGet 包，构建时复制其 LICENSE.txt 和 NOTICE.txt。发布前核对所用 SDK 的分发条款 |

## 发布前素材核对

public 下的 hero.webp、prism.webp、头像、标识、字标、网络与山脊图案、加载动画及原生安装器 SVG 和 Android 矢量资源需由维护者确认原创或取得再分发许可，未核清前不得据本说明推定已获授权。brand.svg 和两张 PWA PNG 图标由 scripts/client-icons.mjs 从 brand-mark.svg 生成，沿用源图授权。发布二进制时需同时保留 Go 依赖的许可和来源信息。
