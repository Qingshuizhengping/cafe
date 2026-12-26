# 豆档

![豆档 · 咖啡豆库与冲煮记录，右侧展示豆档深色界面](./assets/github-cover.jpg)

豆档是一款个人咖啡豆库。拍下豆袋标签，核对识别结果后入库，再记录余量、养豆天数、冲煮与品鉴。支持浅色和深色界面，也可添加到 iPhone 主屏幕。

在「批量 / JSON 导入」中可选最多 9 张照片，最多 5 张同时识别，其余自动排队；逐张查看识别状态、原文并重试。单图的多豆结果会分别列出，照片附给第一颗豆。可粘贴单个豆档或对象数组，核对必填字段后再入库。未提供余量时按净含量初始化。相机预览会在设备支持时显示缩放和闪光灯，系统相机可作为备用入口。

## 日常使用

- 默认进入列表视图，手动切换空间豆仓后可左右滑动、筛选、减豆、查看详情和开始冲煮。深浅色主题切换采用柔和晕染，系统设置减少动效时直接切换。原有本机和账号同步数据兼容。

- 在「数据与备份 → 消息通知」登录账号、主动开启并授权，可在 iPhone 主屏幕 PWA、Android 支持 Web Push 的浏览器以及桌面浏览器接收系统提醒。北京时间 09:00 与 18:00；有新入赏味期或距结束 3 天、有余量且非冷冻/在途的豆时才推送，按账号合并；当天任何已登录设备打开豆档并联网同步后跳过 18:00。关闭开关后所有设备停止推送。
- 豆库顶部的「今天喝哪包」从仍有余量、在参考赏味期的豆里推荐一包；优先推荐临近赏味期结束、或余量不超过 25 g 的豆。刚到赏味期的豆在头三个自然日显示站内提醒，可展开看名单。

- 点击豆库卡片查看完整资料、正反面照片、逐次品鉴和库存历史。在详情页编辑资料、续购、分享或开始冲煮。
- 减豆和品鉴用量会留下消耗记录。编辑、删除品鉴会按用量差额回算当前库存，库存校正单独记录。
- 赏味状态参考烘焙日期和自用记录中的起止天数。未填写时按烘焙后 7–60 天展示，可以调整，并可设置冷冻或在途状态。
- 冲煮页支持三段式、4:6 和自定义分段方案，可按粉水比一键重算水量、按预计时长排段，计时可暂停、继续并在刷新后恢复。完成后保存品鉴时扣除用豆。
- 连上 TIMEMORE 电子秤（Basic3 / Dot / ESPpro）后，冲煮页会实时画出注水量与注水流速曲线，读出粉重、注水量和按实测算出的粉水比，分段按实测注水量推进；完成时把实测水量与粉水比带进品鉴。
- 统计页显示已记录的消耗、花费、库存价值、库存预测和个人评分榜单。历史消费从记录功能启用后累计。
- 数据页可以导出、校验并合并恢复 JSON 备份，包含豆档、图片、库存历史、品鉴和已保存的冲煮方案。同编号但内容不同的数据另存为副本，重复导入相同内容会跳过。

## 识别与数据

启用 GLM 后，选中的豆袋照片会由服务器转发给配置的模型供应商。单张照片在 GLM 不可用或未识别到可用字段时，可以回退到浏览器内的 OCR。

本机模式将资料保存在当前浏览器。登录后，豆档、照片、库存历史、品鉴和冲煮方案会同步到部署者的服务器。草稿和正在进行的冲煮计时保留在当前设备。可在账号面板选择「合并本机资料」，也可随时导出 JSON 备份。

## 本地预览

在本目录运行 `npm ci`、`npm run prepare:release`，然后运行 `python -m http.server 8765`，打开 `http://localhost:8765/`。准备脚本生成 OCR 资源和 `precache.js` 离线清单。

## 部署

发布前运行 `npm run prepare:release`。将 `index.html`、`bridge.html`、`preview.css`、`spatial-archive.css`、`preview.mjs`、`workspace.mjs`、`importer.mjs`、`account.mjs`、`install.css`、`corners.css`、`install-prompt.mjs`、`manifest.webmanifest`、`sw.js`、`precache.js`、`assets/`、`apk/`、`core/`（页面模块）和 `vendor/ocr/` 放到静态站点。站点需使用 HTTPS，并为 `.mjs` 和 `.webmanifest` 提供正确的 MIME 类型。可在数据页下载离线资源。Android 下载提供当前云版 APK。

## 账号服务

在服务器安装生产依赖后运行 `node account-server.mjs`。将 `CAFE_ACCOUNT_ORIGIN` 设为自己的 HTTPS 站点来源，例如 `https://coffee.example.com`，将 `CAFE_ACCOUNT_DB` 设为静态站点目录之外的持久化 SQLite 文件路径。通过同源代理转发 `/api/account/`，并允许 16 MiB 请求体。使用 SQLite 在线备份机制备份账号数据。

### 系统推送
使用 `node -e "console.log(require('web-push').generateVAPIDKeys())"` 生成一对固定 VAPID 密钥（仅一次）。在服务器账号服务环境中保存 `CAFE_PUSH_PUBLIC_KEY`、`CAFE_PUSH_PRIVATE_KEY`、`CAFE_PUSH_SUBJECT`（合法 HTTPS URL 或 mailto 联系地址）。私钥绝不可放进静态文件或 Git。未配置时不会发送通知。账号服务每 15 秒检查北京时间的 9:00 / 18:00，持久化每个订阅的当日/时段发送记录防重复；五分钟内可补偿服务重启，之后不追发旧时段。用户必须登录、主动授权；Android WebView 内若不支持 PushManager 不提示虚假成功。原生 APK 通知需要客户端单独支持。每台浏览器设备要完成授权，退出登录或会话失效后不再向该订阅发送。

## 电子秤

协议按 TIMEMORE 2.6.1 的 `A5 5A` 帧实现：服务 `FFF0`、通知 `FFF1`、写入 `FFF2`，CRC16/MODBUS 大端，重量包 `0x01`。广播识别用 `0xFFFF` 制造商数据（`TES016` Basic3、`TES017` Dot、`TES015` ESPpro）。

- 桌面 Chrome、Edge 和安卓浏览器点「连接电子秤」直接走 Web Bluetooth，数据不经过服务器。
- iOS 的 Safari 和 Chrome 都没有 Web Bluetooth，用「用手机当桥」：在能连蓝牙的设备上打开 `bridge.html` 连秤，两台设备登录同一个账号即可，不用记房间码。
- 中继挂在账号服务上（`/api/scale/relay`）：握手先验登录 Cookie，未登录返回 401；房间按账号 id 隔离，只有推流方能广播，读数只透传重量与流速。房间只存在内存里，不落盘、不记录。需要单独跑时用 `CAFE_SCALE_PORT=8790 CAFE_SCALE_DEBUG_OWNER=u_debug0001 node scale-bridge-server.mjs`（只给本机调试）。
- **必须 HTTPS**：Web Bluetooth 和 WebSocket 中继都要求安全上下文，`http://` 局域网访问时按钮会禁用并给出提示，`localhost` 除外。
- 还没有秤时点「看一下示例曲线」可以先看图表效果；零点是手动按钮，清零后先倒粉，粉重会自己记下来。

### 反向代理

WebSocket 握手需要把 `Upgrade` 与 `Connection` 头透传给账号服务，否则 iOS 路线的中继会 502。

Nginx：

```nginx
location /api/scale/ {
    proxy_pass http://127.0.0.1:1635;
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
    proxy_set_header Host $host;
    proxy_read_timeout 3600s;
}
```

Caddy（`reverse_proxy` 默认已处理 WebSocket，确认 `X-Forwarded-Proto` 为 `https` 即可）：

```caddyfile
coffee.example.com {
    handle /api/scale/* {
        reverse_proxy 127.0.0.1:1635
    }
    handle {
        root * /var/www/doudang
        encode gzip
        try_files {path} {path}/index.html
        file_server
    }
}
```

浏览器用 `wss://` 连接，所以站点证书要覆盖这个域名；代理层不要缓存 `/api/scale/`，也不要加 `X-Frame-Options` 之外的拦路配置。

## iPhone 安装

用自己的站点地址运行 `node make-profile.mjs https://coffee.example.com/`，生成带豆档图标的 `doudang.mobileconfig`。将描述文件放到自己的站点上，并设置 MIME 类型为 `application/x-apple-aspen-config`。在 iPhone 的 Safari 中下载后，前往「设置 → 已下载描述文件」安装。

## GLM 识别

在服务器安装生产依赖后，用 Node.js 20.20 或更新版本运行 `vision-server.mjs`，并将站点的 `/api/vision` 转发到识别服务。使用服务端环境变量配置供应商的 HTTPS 接口、视觉模型和 API 密钥，变量名可查看 [服务端配置入口](./vision-server.mjs)。实际密钥和服务端配置应保存在部署环境中。年度报告的本地摘要可离线查看。AI 解读需要把同源 `/api/yearly-report` 转发到同一个识别服务，代理应关闭响应缓冲。信任本机代理时，识别和年度报告路由均需用真实客户端地址覆盖 `X-Real-IP`。年度报告独立限制全站每小时 24 次、每个来源每小时 4 次，同一时刻处理 2 个请求。文本模型可通过 `CAFE_REPORT_MODEL` 指定，默认沿用识别模型。

## 致谢 / Acknowledgements

豆档的设计与开发离不开开源社区的分享。感谢以下项目的作者及所有贡献者。

### 参考项目

- [Brew Guide — chuthree](https://github.com/chuthree/brew-guide)（GPL-3.0）：豆仓管理、冲煮与品鉴记录，以及拍照识别后核对入库的流程设计参考。
- [liquid-glass-web — Jason Poindexter](https://github.com/jpoindexter/liquid-glass-web)（MIT）：液态玻璃的圆角 SDF、光学折射与边缘高光技术参考；豆档在 [WebGL 实现](./core/liquid-glass.mjs) 中注明了来源。

### 设计灵感

- [RonDesignLab · ClauseOS](https://rondesignlab.com/cases/clause-os-compliance-management-saas)：空间豆仓的三维卡片堆叠及浏览交互灵感。
- [Apple Human Interface Guidelines — Materials](https://developer.apple.com/design/human-interface-guidelines/materials) 与 [Meet Liquid Glass](https://developer.apple.com/videos/play/wwdc2025/219/)：材质层次、连续圆角与玻璃视觉设计参考。豆档为 Web 实现，不是 Apple 原生 Liquid Glass API。

以上设计案例与设计指南单独列出，不作为开源代码依赖或授权声明。

### 开源技术依赖

| 项目 | 在豆档中的用途 | 许可证 |
| --- | --- | --- |
| [Tesseract.js](https://github.com/naptha/tesseract.js) / [Tesseract.js-core](https://github.com/naptha/tesseract.js-core) / [Tesseract OCR](https://github.com/tesseract-ocr/tesseract) | 浏览器内 OCR 识别及 WebAssembly 引擎 | Apache-2.0 |
| [Tessdata](https://github.com/naptha/tessdata) / [Tessdata Best](https://github.com/tesseract-ocr/tessdata_best) | 简体中文与英文 OCR 语言数据（`@tesseract.js-data/chi_sim`、`@tesseract.js-data/eng`） | 上游语言数据 Apache-2.0；npm 数据包元数据 MIT |
| [better-sqlite3](https://github.com/WiseLibs/better-sqlite3) / [SQLite](https://sqlite.org/) | 账号与豆档数据持久化 | MIT；SQLite 为公有领域 |
| [sharp](https://github.com/lovell/sharp) / [libvips](https://github.com/libvips/libvips) | 服务端图像处理 | Apache-2.0；libvips LGPL-2.1-or-later |
| [web-push](https://github.com/web-push-libs/web-push) | 赏味期 Web Push 通知 | MPL-2.0 |
| [markdown-it](https://github.com/markdown-it/markdown-it) | 年度报告 Markdown 渲染 | MIT |
| [html2canvas](https://github.com/niklasvh/html2canvas) | 年度报告图片导出 | MIT |

直接依赖版本见 [package.json](./package.json)，完整 npm 依赖树与锁定版本见 [package-lock.json](./package-lock.json)。第三方组件及其版权、许可证、通知仍遵循各自的上游条款；致谢并不替代其许可证要求，也不代表上游作者参与或认可豆档。

特别感谢每一位持续维护开源项目、提供技术资料及分享设计经验的贡献者。
