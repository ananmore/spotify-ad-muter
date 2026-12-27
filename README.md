# Spotify Ad Muter 🔇

[![Chrome MV3](https://img.shields.io/badge/Chrome-Manifest%20V3-4285F4?logo=googlechrome&logoColor=white)](https://developer.chrome.com/docs/extensions/develop/migrate) [![License](https://img.shields.io/badge/license-MIT-green)](LICENSE)

**Chrome / Edge 浏览器扩展（Manifest V3）**：Spotify 网页版（open.spotify.com）广告一出现就自动静音，广告结束自动恢复原音量。

不改播放进度、不硬拦网络——**在页面主世界 hook `HTMLMediaElement.prototype.play` 设 `muted`**，可选广告期间 2x 温和加速（卡住即自动退回纯静音）；无 MutationObserver、无全页 DOM 遍历。

## ✨ 特性

- 🎯 **广告检测**：每 600ms 轮询几个固定的 `data-testid` 节点与 `now-playing-widget` 的 aria-label / 链接，命中广告即静音
- 🔇 **纯静音策略**：`main-hook.js` 在页面主世界（MAIN world）hook `play()` 抓住真实媒体元素并设 `muted = true`；若 Spotify 把音频藏在 Shadow DOM / 游离节点导致抓不到，则回退点击界面静音按钮；广告结束恢复原音量。无 `currentTime` seek；广告期间可选 2x 倍速，一旦播放停滞 / 倍速被重置 / 超时（30s）立即恢复原速并退回纯静音
- 🛡️ **全程 try/catch**：脚本任何异常都不影响 Spotify 页面本身
- 🏷️ **右下角浮标**：广告静音期间显示「🔇 广告已静音 · 累计 N 次」
- ⚡ **温和加速 + 自动回退**：广告期间 2x 加速缩短等待；一旦检测到停滞或倍速被重置，自动恢复原速并退回纯静音（等同 v1.6 行为）
- ⚙️ **弹窗设置**：启用 / 广告期间静音 / 2x 加速 / 浮标显示，四个开关即开即用
- 📜 **内置日志**：弹窗中可查看、复制、清空运行日志（F12 控制台过滤 `[SpotifyAdMuter]` 也可）
- 🔍 **权限极小**：`storage` + `activeTab`，host 权限仅 `https://open.spotify.com/*`

## 📥 安装

1. 下载 [Release](https://github.com/ananmore/spotify-ad-muter/releases) 中的 `spotify-ad-muter-v1.7.0.zip` 并解压（或直接 clone 本仓库）
2. 打开 `chrome://extensions/`
3. 右上角打开**开发者模式**
4. 点击**加载已解压的扩展程序**，选择解压后的文件夹
5. 打开 <https://open.spotify.com/> 正常听歌即可，广告出现时右下角会出现浮标

> Edge：`edge://extensions/` → 开启「开发人员模式」 → 「加载解压缩的扩展」，步骤相同。

## 🚀 使用

装好后无需任何配置，扩展自动工作：

- **广告出现** → 自动静音，右下角浮标提示
- **广告结束** → 自动恢复原音量
- 点击浏览器工具栏扩展图标可查看状态、累计拦截次数，并切换四个开关

控制台调试（Spotify 页面按 F12）：

```js
__spotifyAdMuter.getState()   // 当前状态（是否在广告中、是否静音、audio 数量）
__spotifyAdMuter.detectAd()   // 当前是否判定为广告
```

广告来了没静音？执行 `__spotifyAdMuter.detectAd()` 返回 `false` 说明选择器没命中，欢迎提 [Issue](https://github.com/ananmore/spotify-ad-muter/issues) 附上 `document.querySelector('[data-testid="now-playing-widget"]').outerHTML.slice(0, 1500)` 的输出来补充选择器。

## 🗂️ 项目结构

```
spotify-ad-muter/
├─ manifest.json    # MV3 清单，权限仅 open.spotify.com
├─ main-hook.js     # 页面主世界音频钩子 + 2x 加速自动回退（v1.7）
├─ content.js       # 广告检测 + 静音控制 + 日志（核心逻辑）
├─ content.css      # 浮标样式
├─ popup.html       # 弹窗界面
├─ popup.js         # 弹窗逻辑（开关、状态、日志）
├─ log-server.py    # 可选：本地日志接收服务（127.0.0.1:8790）
├─ icons/           # 16/32/48/128 图标
└─ demo/            # 本地 mock 页面（用于开发测试）
```

## 🧪 本地开发 / 测试

- `demo/mock-spotify.html` 是一个模拟 Spotify 底栏的测试页：`__setAd(true)` 模拟广告出现、`__setAd(false)` 模拟结束
- 可选运行 `python log-server.py`，扩展会把日志同时 POST 到 `http://127.0.0.1:8790/`，写入 `logs/spotify-ad-muter.log`（服务没开则自动忽略）

## 📜 版本历史

| 版本 | 做法 | 结果 |
|---|---|---|
| v1.1 | `audio.currentTime` 跳到结尾 + 16x 倍速 | 打乱 Spotify 播放校验，播放器卡死 ❌ |
| v1.2 | `setInterval` + `MutationObserver` 高频扫全页 DOM | Spotify DOM 巨大，页面无响应 ❌ |
| v1.3 | 只用 `audio.muted` 静音，极轻量轮询 | 无卡顿风险 ✅ |
| v1.4 | v1.3 + 内置日志（console / storage / 本地日志服务） | 可观测性 ✅ |
| v1.5.0 | 修复浮标函数报错（`showBadge is not a function`），整理发布 | ✅ |
| v1.6.0 | 修复 `document.querySelectorAll('audio')` 恒为 0 导致静音失效：新增主世界 `play` 钩子 + 界面静音按钮兜底 | ✅ |
| **v1.7.0** | 新增广告期间 2x 温和加速（不动 currentTime），停滞 / 倍速被重置 / 超时自动回退纯静音 | 当前版本 ✅ |

> 如果页面因旧版本（v1.1/v1.2）卡死打不开：在 `chrome://extensions/` 关闭或移除扩展 → F5 刷新 Spotify → 仍转圈则 F12 → `Application` → `Storage` → **Clear site data** → 再刷新。

## ⚠️ 已知边界

- 只处理**音频广告**；页面插屏、横幅、播客口播广告不在覆盖范围
- 依赖 Spotify DOM 标记（`data-testid` 等），Spotify 改版后可能需要更新选择器
- 不要同时启用 uBlock Origin / Brave Shields / AdGuard 对 open.spotify.com 的硬拦截，否则播放器可能卡死
- 静音属于规避广告的形式，Spotify ToS 保留处置权，建议仅个人使用

## 📄 License

MIT
