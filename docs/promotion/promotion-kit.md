# SPlayer-Next Mobile 宣传文案包

> 本文件是各平台宣传素材汇总，发布前请确认 Releases 里有最新版 APK，README 首屏已有截图。

## 一句话定位

- 中文：SPlayer-Next Mobile —— Android 上以歌词为核心的音乐播放器：逐字滚动、桌面悬浮歌词、自建服务器串流、LX Music 源脚本直接用。
- English: SPlayer-Next Mobile — the Android music player built around lyrics: word-by-word highlighting, floating desktop lyrics, self-hosted streaming, and drop-in LX Music source scripts.

## 三个核心卖点

1. 歌词天花板：LRC / 增强 LRC / QRC / YRC / TTML 全格式，逐字高亮 + 翻译，桌面悬浮歌词（可拖拽锁定、竖排、描边），通知栏歌词
2. 自建串流：Subsonic 全家桶（Navidrome / Gonic / LMS）+ Jellyfin + Emby，SQLite 原子快照同步，凭据 Keystore 加密
3. 插件生态：Web Worker 沙箱 + 权限管控，内置插件市场，LX Music 源脚本零修改直接跑

## Reddit（r/Android, r/selfhosted, r/fossdroid）

**[Project] SPlayer-Next Mobile — Android player with word-by-word lyrics, floating lyric overlay, Subsonic/Jellyfin/Emby streaming**

Hi all! I've been building an Android music player where lyrics are the star of the show:

- Every lyric format you've heard of: LRC, enhanced LRC, QRC, YRC, TTML — with word-by-word highlighting and translations
- A floating, draggable, lockable lyric overlay that sits on top of any app
- Streaming from your own servers: Subsonic family (Navidrome, Gonic, LMS...), Jellyfin, Emby — encrypted credentials, atomic SQLite sync
- User-installable JS plugin system in a Web Worker sandbox; existing LX Music source scripts run unmodified
- Media3/ExoPlayer with a real MediaSession, AGPL-3.0, APKs on GitHub Releases (Android 8+)

Repo: https://github.com/LiuyeStudio/SPlayer-Next-Mobile

Feedback welcome — especially from Navidrome/Jellyfin users!

## V2EX / 酷安

分享一个自己写的 Android 歌词向音乐播放器：SPlayer-Next Mobile

主要特性：

- 歌词支持到变态级：LRC / 增强LRC / QRC / YRC / TTML，逐字高亮带翻译
- 安卓桌面歌词悬浮窗：可拖拽、可锁定、竖排、描边，长句自动滚动
- 串流党福音：Subsonic 系（Navidrome / Gonic / LMS）、Jellyfin、Emby 全支持，凭据 Keystore 加密
- 插件系统兼容 LX Music 源脚本，老脚本零修改直接用，Web Worker 沙箱运行
- 网易云 / QQ / 酷狗 / 酷我 / 咪咕通过插件接入

AGPL-3.0 开源，APK 在 GitHub Releases：https://github.com/LiuyeStudio/SPlayer-Next-Mobile/releases
求反馈，尤其是 Navidrome / Jellyfin 用户

## X / Twitter

SPlayer-Next Mobile: the Android music player built around lyrics. QRC/YRC/TTML word-by-word highlighting, floating lyric overlay, self-hosted streaming (Subsonic/Jellyfin/Emby), and LX Music scripts that just work. Open source, AGPL-3.0.
https://github.com/LiuyeStudio/SPlayer-Next-Mobile
#Android #opensource #selfhosted

## Hacker News（Show HN）

标题：Show HN: SPlayer-Next Mobile – Android music player with word-by-word lyrics and self-hosted streaming

首评：Hi HN! This started as a mobile port of SPlayer-Next but has become its own line: a Vue 3/Capacitor renderer with Kotlin adapters, Media3 playback, a lyric engine supporting QRC/YRC/TTML word-by-word karaoke highlighting, a floating lyric overlay window, and a plugin runtime in a Web Worker sandbox that runs existing LX Music source scripts unmodified. AGPL-3.0. Happy to answer questions about the Capacitor/Android architecture.

## 发布节奏

| 时间 | 动作 |
| --- | --- |
| D1 | README 首屏加截图/GIF |
| D1-2 | V2EX 分享创造节点 + 酷安发布 |
| D3 | Reddit r/Android + r/selfhosted + r/fossdroid |
| D4 | Show HN（周二至周四北美时间早 8-10 点） |
| D5-7 | X / 微博 / 小红书截图帖；少数派、小众软件投稿 |
| D14 | 社区反馈版本更新帖，二次曝光