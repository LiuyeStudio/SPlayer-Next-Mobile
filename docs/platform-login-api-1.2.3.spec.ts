import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  OFFICIAL_FEATURE_ACCESS,
  OFFICIAL_RECOMMEND_ACCESS,
  OFFICIAL_USER_ACCESS,
} from "../src/platform/android/online/routing/capabilities";

const repoRoot = resolve(process.cwd());
const docPath = join(repoRoot, "docs", "platform-login-api-1.2.3.md");
const doc = readFileSync(docPath, "utf8");

/** 读取仓库文本，供文档与最终实现的契约核对 */
const source = (relativePath: string): string => readFileSync(join(repoRoot, relativePath), "utf8");

/** 取指定二级标题到下一个二级标题之间的正文 */
const section = (number: number): string => {
  const marker = `\n## ${number}. `;
  const start = doc.indexOf(marker);
  if (start < 0) return "";
  const end = doc.indexOf("\n## ", start + marker.length);
  return doc.slice(start, end < 0 ? undefined : end);
};

/** 取指定三级平台小节正文 */
const platform = (heading: string): string => {
  const marker = `\n### ${heading}`;
  const start = doc.indexOf(marker);
  if (start < 0) return "";
  const end = doc.indexOf("\n### ", start + marker.length);
  return doc.slice(start, end < 0 ? undefined : end);
};

describe("Android 平台网页登录 API 文档", () => {
  it("保留版本标题与全部必需章节", () => {
    expect(doc).toMatch(/^# Android 平台网页登录 API（1\.2\.3）/);
    const titles = [
      "入口速查",
      "在应用里打开网页及手动登录步骤",
      "原生网页约束、脚本与最终判定",
      "分平台实现差异",
      "回调、终态、界面反馈与错误处理",
      "调试日志、脱敏与排障",
      "已知限制与当前处理汇总",
      "实现核对、验证范围与验收清单",
    ];
    titles.forEach((title, index) => {
      expect(section(index + 1)).toContain(`## ${index + 1}. ${title}`);
    });
  });

  it("三平台各有入口、流程、终态和验证失败替代说明", () => {
    const platforms = [
      ["4.1 QQ 音乐", "https://y.qq.com/", "uin"],
      ["4.2 酷狗音乐", "https://www.kugou.com/", "userid"],
      ["4.3 酷我音乐", "https://www.kuwo.cn/", "websid"],
    ];
    platforms.forEach(([heading, url, field]) => {
      const text = platform(heading);
      expect(text).toContain(url);
      expect(text).toContain(field);
      expect(text).toMatch(/入口/);
      expect(text).toMatch(/成功/);
      expect(text).toMatch(/取消/);
      expect(text).toMatch(/超时/);
      expect(text).toMatch(/人机验证/);
      expect(text).toMatch(/Cookie 登录/);
      expect(text).toMatch(/不能绕过|不能代替|不能解决|无法通过/);
    });
    expect(platform("4.1 QQ 音乐")).toContain("可见授权");
    expect(platform("4.1 QQ 音乐")).toContain("QQ_THEME");
    expect(platform("4.2 酷狗音乐")).toContain("regok.html");
    expect(platform("4.2 酷狗音乐")).toContain("不通过 `location.href`");
    expect(platform("4.3 酷我音乐")).toContain("LOCAL_CREDENTIAL_PLATFORMS");
  });

  it("记录实际调用链、终态、时限、日志与验证边界", () => {
    expect(doc).toContain("normalizeNativePlatformLoginResult");
    expect(doc).toContain("openPlatformLogin");
    expect(doc).toContain("handlePlatformLoginResult");
    expect(doc).toContain("PlatformLoginActivity");
    expect(doc).toContain("PlatformLoginScripts");
    expect(doc).toContain("PlatformLoginFlowPolicy");
    expect(doc).toContain("PlatformLoginBridgePolicy");
    expect(doc).toContain("savePlatformCookies");
    for (const status of ["success", "canceled", "timeout", "error", "unsupported"]) {
      expect(section(5)).toContain(`\`${status}\``);
    }
    for (const reason of [
      "completed",
      "user-canceled",
      "login-timeout",
      "webview-unavailable",
      "navigation-blocked",
      "credential-missing",
      "bridge-error",
      "unsupported-platform",
    ]) {
      expect(doc).toContain(`\`${reason}\``);
    }
    expect(doc).toMatch(/90,000ms|90 秒/);
    expect(doc).toMatch(/12,000ms|12 秒/);
    expect(doc).toContain("PlatformLogin");
    expect(doc).toContain("SplayerCookie");
    expect(doc).toContain("没有进行真机或模拟器");
    expect(doc).toContain("不会发送给官网");
    expect(doc).toContain("凭据已保存（未验证）");
    expect(doc).toContain("normalizeNativePlatformLoginResult");
    expect(doc).toContain("PlatformLoginBridgePolicy.resolve");
    expect(doc).toContain("sanitizePlatformLoginMessage");
    expect(doc).toContain("describePlatformLoginFailure");
    expect(doc).toContain("常量时间");
    expect(doc).toContain("可见 WebView");
    expect(doc).toContain("宽限结束只回到等待状态");
    expect(doc).toContain("所有页面阶段都只是提示或复核时机");
  });

  it("关键常量、入口与页面策略和当前实现一致", () => {
    const config = source("android/app/src/main/java/com/splayer/next/PlatformLoginConfig.kt");
    const flow = source("android/app/src/main/java/com/splayer/next/PlatformLoginFlowPolicy.kt");
    const scripts = source("android/app/src/main/java/com/splayer/next/PlatformLoginScripts.kt");
    const activity = source("android/app/src/main/java/com/splayer/next/PlatformLoginActivity.kt");
    const dialog = source("src/components/modals/PlatformLoginDialog.vue");

    const urls = [...config.matchAll(/loginUrl = "([^"]+)"/g)].map((match) => match[1]);
    expect(urls).toEqual(
      expect.arrayContaining([
        "https://www.kuwo.cn/",
        "https://www.kugou.com/",
        "https://y.qq.com/",
      ]),
    );
    urls
      .filter((url) =>
        ["https://www.kuwo.cn/", "https://www.kugou.com/", "https://y.qq.com/"].includes(url),
      )
      .forEach((url) => expect(doc).toContain(`<${url}>`));

    const timeout = flow.match(/LOGIN_TIMEOUT_MS = ([\d_]+)L/)?.[1];
    const grace = flow.match(/CREDENTIAL_GRACE_MS = ([\d_]+)L/)?.[1];
    expect(timeout).toBe("90_000");
    expect(grace).toBe("12_000");
    expect(activity).toContain("MAX_POPUP_WEBVIEWS = 4");
    expect(activity).toContain("SecureRandom");
    expect(activity).toContain("MessageDigest.isEqual");
    expect(activity).toContain("WebViewCompat.addWebMessageListener");
    expect(activity).toContain("addJavascriptInterface(FallbackPageBridge(web)");
    expect(activity).toContain("__splayerPlatformLoginNative");
    expect(activity).toContain("@JavascriptInterface");
    expect(activity).toContain("originOf(web.url)");
    expect(activity).toContain("dismissPopup(popups.last())");
    expect(flow).toContain('PAGE_MESSAGE_TYPE = "splayer-platform-login"');
    expect(scripts).toContain("window.splayerPlatformLogin");
    expect(scripts).toContain('Regex("[a-f0-9]{32}")');
    expect(scripts).toContain("/common/html/login/regok.html");
    expect(scripts).toContain("QQ_GRAPH_THEME");
    expect(scripts).toContain("KUGOU_FRAME_THEME");
    expect(scripts).toContain("staticssl.kugou.com");
    expect(activity).toContain("popupClosedMessage");
    expect(dialog).toContain("openDetailed");
    expect(dialog).toContain("loginNativeMessage");
    const account = source("src/components/settings/custom/PlatformAccount.vue");
    const feedback = source("src/utils/platformLoginFeedback.ts");
    expect(dialog).toContain("describePlatformLoginFailure");
    expect(dialog).toContain('from "@/utils/platformLoginFeedback"');
    expect(dialog).not.toContain("sanitizePlatformLoginMessage");
    expect(account).toContain("openWebLoginDetailed");
    expect(account).toContain("describePlatformLoginFailure");
    expect(account).toContain('from "@/utils/platformLoginFeedback"');
    expect(account).not.toContain("sanitizePlatformLoginMessage");
    expect(feedback).toContain("sanitizePlatformLoginMessage");
    expect(feedback).toContain("sanitizePlatformLoginMessage(feedback.message)");
    expect(doc).toContain("addJavascriptInterface");
    expect(doc).toContain("__splayerPlatformLoginNative");
    expect(doc).toContain("relayDeferred");
    expect(doc).toContain("staticssl.kugou.com");
    expect(doc).toContain("fail-closed");
    expect(doc).toContain("109 项通过");
  });

  it("说明不绕过验证且不包含真实凭据样例", () => {
    expect(doc).toMatch(/不会自动跳过|不绕过|不自动处理/);
    expect(doc).toContain("不要把账号密码填进 Cookie 框");
    expect(doc).toContain("不要向文档、issue、测试或日志提交真实 token、Cookie、验证码、密码");
    expect(doc).not.toMatch(
      /(?:^|[^A-Za-z0-9_])(?:MUSIC_U|qm_keyst|KuGouToken|websid|passport_csrf_token|pacmtoken)\s*=\s*(?!\.\.\.)[A-Za-z0-9%._-]{4,}/m,
    );
    expect(doc).not.toMatch(/eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/);
  });

  it("列出的仓库源码路径都存在", () => {
    const paths = new Set(
      [...doc.matchAll(/`((?:src|shared|android)\/[^`\n]+\.(?:ts|vue|kt))`/g)].map(
        (match) => match[1],
      ),
    );
    expect(paths.size).toBeGreaterThan(10);
    [...paths].forEach((relativePath) => {
      expect(existsSync(resolve(repoRoot, relativePath)), relativePath).toBe(true);
    });
  });

  it("最终稿不保留待核对占位标记", () => {
    expect(doc).not.toContain("PENDING_UI_FEEDBACK");
    expect(doc).not.toContain("以最终实现核对");
    expect(doc).not.toContain("待主智能体核对");
  });

  it("不保留已纠正的旧流程说法", () => {
    for (const stale of [
      "只把首个允许的官方 HTTPS 地址交给主 WebView 加载",
      "宽限结束或原生判定无凭据",
      "`error` 才转成原生错误终态",
      "QQ 弹窗/入口 8s 未出现",
      "drainFallbackPageMessages",
      "原生每 500ms `drain",
      "官方主帧只读转发队列",
      "docs/platform-login-api-1.2.3.md:",
    ]) {
      expect(doc).not.toContain(stale);
    }
  });

  it("保留登录正文并新增独立的官方在线能力章节", () => {
    expect(doc).toContain("## 9. 1.2.3 官方在线能力接入矩阵/接口实测与限制");
    const online = section(9);
    for (const title of [
      "### 9.1 证据口径",
      "### 9.2 最终功能矩阵",
      "### 9.3 推荐场景与账号范围门控",
      "### 9.4 QQ 音乐",
      "### 9.5 酷狗音乐",
      "### 9.6 酷我音乐",
      "### 9.7 咪咕音乐",
      "### 9.8 验证范围、脱敏与回归清单",
    ]) {
      expect(online).toContain(title);
    }
    for (const term of ["公开", "匿名 live", "仅单测", "unsupported", "需登录"]) {
      expect(online).toContain(term);
    }
    expect(doc).toContain("normalizeNativePlatformLoginResult");
    expect(doc).toContain("PlatformLoginBridgePolicy.resolve");
    expect(doc).toContain("常量时间");
    expect(online).not.toContain("已实测通过");
    expect(online).not.toContain("待主智能体核对");
  });

  it("在线能力契约与最终路由表一致", () => {
    expect(OFFICIAL_FEATURE_ACCESS).toEqual({
      netease: {
        search: "public",
        songUrl: "public",
        songDetail: "public",
        lyrics: "public",
        comments: "public",
        cover: "public",
        album: "public",
        artist: "public",
        playlist: "public",
        recommend: "public",
        user: "authenticated",
      },
      qqmusic: {
        search: "public",
        songUrl: "public",
        songDetail: "public",
        lyrics: "public",
        comments: "public",
        cover: "public",
        album: "public",
        artist: "public",
        playlist: "public",
      },
      kugou: {
        search: "public",
        songUrl: "public",
        songDetail: "public",
        lyrics: "public",
        comments: "public",
        cover: "public",
        album: "public",
        artist: "public",
        playlist: "public",
        recommend: "authenticated",
        user: "authenticated",
      },
      kuwo: {
        search: "public",
        songUrl: "public",
        songDetail: "public",
        lyrics: "public",
        comments: "public",
        cover: "public",
        album: "public",
        artist: "public",
        playlist: "public",
        recommend: "public",
      },
      migu: {
        search: "public",
        songUrl: "public",
        songDetail: "public",
        lyrics: "public",
        comments: "public",
        cover: "public",
        album: "public",
        artist: "public",
        playlist: "public",
        recommend: "public",
      },
    });
    expect(OFFICIAL_RECOMMEND_ACCESS).toEqual({
      netease: {
        home: "public",
        daily: "authenticated",
        personalFm: "authenticated",
        heart: "authenticated",
      },
      qqmusic: {},
      kugou: { daily: "authenticated", personalFm: "authenticated" },
      kuwo: { home: "public" },
      migu: { home: "public", daily: "public", personalFm: "public" },
    });
    expect(OFFICIAL_USER_ACCESS).toEqual({
      netease: {
        profile: "authenticated",
        likedSongs: "authenticated",
        favorites: "authenticated",
      },
      qqmusic: {},
      kugou: {},
      kuwo: {},
      migu: {},
    });
  });

  it("在线能力矩阵区分匿名 live、单测和未支持", () => {
    const online = section(9);
    const compact = online.replace(/[ \t]+/g, " ");
    const row = (label: string): string =>
      online.split("\n").find((line) => line.startsWith(`| ${label}`)) ?? "";
    const liveColumnCount = (label: string): number =>
      (row(label).match(/匿名 live/g) ?? []).length;
    for (const label of [
      "搜索（search）",
      "歌曲详情（songDetail）",
      "歌词（lyrics）",
      "评论（comments）",
      "封面（cover）",
      "专辑（album）",
      "歌手（artist）",
      "歌单（playlist）",
    ]) {
      expect(liveColumnCount(label), label).toBe(4);
    }
    expect(row("搜索（search）")).toContain("其他分类单测");
    expect(row("播放地址（songUrl）")).toMatch(/live/);
    expect(row("播放地址（songUrl）")).not.toContain("高档音质已支持");
    for (const text of ["付费受限", "基础音质匿名 live", "会员未测"]) {
      expect(row("播放地址（songUrl）")).toContain(text);
    }
    expect(row("推荐（recommend）")).toContain("显式 unsupported（501）");
    expect(row("推荐（recommend）")).toContain("仅单测（未 live）");
    expect(row("推荐（recommend）")).toContain("仅 home 匿名 live");
    expect(row("推荐（recommend）")).toContain("home、daily、personalFm 匿名 live");
    expect(row("用户（user）")).toContain("登录与会员仅单测");
    expect(row("用户（user）")).toContain("账号路由未开放");
    expect(row("用户（user）")).toContain("显式 501 unsupported");
    expect(row("用户（user）")).toContain("未接入");

    expect(compact).toContain("| `home` 首页发现 | — | — | 公开 · 官方首页歌单匿名 live");
    expect(compact).toContain("| `daily` 每日推荐 | — | 需登录 · 仅单测 | — · 未实现，显式 501");
    expect(online).toContain("匿名固定 5 首（PRIVATE_FM），不是账号个性化");
    expect(online).toContain("`heart` 没有登记、界面不开放");
    expect(online).toContain("`attempts` 为空");
    expect(online).toContain("不能把错误包装成 `code: 200`");
    expect(online).toContain("全程未输入真实账号、Cookie、token 或会员凭据");
    expect(online).toContain("没有提交真实登录会话");
  });

  it("每项官方能力均写明入口、函数或明确的派生方式", () => {
    const online = section(9);
    for (const marker of [
      "DoSearchForQQMusicLite",
      "get_song_detail_yqq",
      "GetPlayLyricInfo",
      "GetHotCommentList",
      "AlbumSongList",
      "GetSingerSongList",
      "fcg_ucc_getcdinfo_byids_cp.fcg",
      "GetVkey",
      "qqRecommend",
      "qqUserDetail",
      "mobilecdn.kugou.com/api/v3/search/song",
      "getSongInfo.php",
      "lyrics.kugou.com/search",
      "/mcomment/v1/cmtlist",
      "fillCover",
      "/kmr/v2/albums",
      "/kmr/v3/author",
      "/pubsongs/v2/get_other_list_file_nofilt",
      "/v5/url",
      "/everyday_song_recommend",
      "/v2/personal_recommend",
      "/v3/get_my_info",
      "search.kuwo.cn/r.s",
      "/api/www/music/musicInfo",
      "getlyric",
      "comment.kuwo.cn/com.s",
      "kwCover",
      "/api/www/album/albumInfo",
      "/api/www/artist/artist",
      "/api/www/playlist/playListInfo",
      "antiserver.kuwo.cn/anti.s",
      "/api/www/rcm/index/playlist",
      "kwUserProfile",
      "kwUserLikes",
      "music_search/v3/search/searchAll",
      "by-songids/v2.0",
      "listenSong.do",
      "mgLyric",
      "comment/stack/v1.0",
      "mgCover",
      "/resource/album/v2.0",
      "/pc/bmw/singer/info/v1.1",
      "/resource/playlist/v2.0",
      "TODAY_RECOMMEND",
      "PRIVATE_FM",
      "recommend_playlist",
      "OFFICIAL_RECOMMEND_ACCESS.migu",
    ]) {
      expect(online, marker).toContain(marker);
    }
  });
});
