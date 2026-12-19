import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const repoRoot = resolve(process.cwd());
const docPath = join(repoRoot, "docs", "platform-login-api-1.2.3.md");
const doc = readFileSync(docPath, "utf8");

/** 读取仓库文本，供文档与冻结实现做契约核对 */
const source = (relativePath: string): string => readFileSync(join(repoRoot, relativePath), "utf8");

/** 取指定编号的二级章节正文 */
const section = (number: number): string => {
  const marker = `\n## ${number}. `;
  const start = doc.indexOf(marker);
  if (start < 0) return "";
  const end = doc.indexOf("\n## ", start + marker.length);
  return doc.slice(start, end < 0 ? undefined : end);
};

describe("Android 1.2.3 登录、在线能力与通知栏说明", () => {
  it("保留版本标题与完整章节", () => {
    expect(doc).toMatch(/^# Android 平台登录、在线能力与通知栏歌词（1\.2\.3）/);
    expect(doc).not.toMatch(/<acp|<system-reminder/);
    const titles = [
      "最终范围",
      "网易云音乐：官方网页登录",
      "界面：保留真实结果，不制造阻塞卡片",
      "非网易云在线能力：插件宿主契约",
      "通知栏歌词：显示翻译",
      "通知栏收藏与后台控件：原生意图与恢复重放",
      "调试日志与排障",
      "验证证据与源码索引",
    ];
    titles.forEach((title, index) =>
      expect(section(index + 1)).toContain(`## ${index + 1}. ${title}`),
    );
    expect(doc.length).toBeLessThan(32_000);
  });

  it("应用登录与账号适配器只有网易云", () => {
    const config = source("android/app/src/main/java/com/splayer/next/PlatformLoginConfig.kt");
    expect(
      [...config.matchAll(/"([a-z]+)" to PlatformLoginSpec\(/g)].map((match) => match[1]),
    ).toEqual(["netease"]);
    expect(config).toContain("val desktopUserAgent: Boolean = false");
    const android = source("src/apis/login/android.ts");
    expect(android).toContain("export const androidPlatformAccountAdapters");
    expect(android).toContain("netease: {");
    const adapterBody = android.slice(
      android.indexOf("export const androidPlatformAccountAdapters"),
    );
    expect(adapterBody).not.toMatch(/\b(?:qqmusic|kugou|kuwo|migu):\s*\{/);
    expect(source("src/platform/android/online/platformAuth.ts")).toContain(
      'if (platform !== "netease")',
    );
    expect(section(1)).toContain("只支持**网易云音乐**");
    expect(section(2)).toMatch(/非网易云.*unsupported-platform/s);
  });

  it("网易云网页登录链与原生安全边界一致", () => {
    const activity = source("android/app/src/main/java/com/splayer/next/PlatformLoginActivity.kt");
    const flow = source("android/app/src/main/java/com/splayer/next/PlatformLoginFlowPolicy.kt");
    expect(activity).toContain("addWebMessageListener");
    expect(activity).toContain("MessageDigest.isEqual");
    expect(flow).toContain("LOGIN_TIMEOUT_MS = 90_000L");
    expect(flow).toContain("CREDENTIAL_GRACE_MS = 12_000L");
    expect(source("src/platform/android/online/platformProfiles.ts")).toContain(
      "https://music.163.com/api/w/nuser/account/get",
    );
    for (const fact of ["90 秒", "12 秒", "600 ms", "MUSIC_U", "不处理或绕过官方验证码"]) {
      expect(section(2)).toContain(fact);
    }
  });

  it("旧多平台网页入口不再作为当前用法，也没有凭据值", () => {
    expect(doc).toContain("取代旧版 QQ 音乐／酷狗音乐／酷我音乐网页登录");
    expect(doc).toContain("酷我自动直达快捷登录");
    expect(doc).toContain("酷狗官方登录页内嵌腾讯验证码子帧");
    expect(doc).toContain("不应按旧示例调用");
    expect(doc).not.toMatch(/m\.kuwo\.cn|turing\.captcha\.(?:qcloud|gtimg)\.com/);
    expect(doc).not.toMatch(
      /MUSIC_U\s*=\s*[0-9A-Za-z%_-]{8,}|(?:access_token|refresh_token|password)\s*[:=]\s*["'][^"']+/i,
    );
    expect(doc).not.toMatch(/绕过(?:验证码|登录|授权|付费)/);
  });

  it("界面规则不移除搜索平台选择，也不冒充在线结果", () => {
    const ui = section(3);
    expect(ui).toContain("保留真实结果");
    expect(ui).toContain("普通 neutral 空态");
    expect(ui).toContain("inline `selectedPlatformHint`");
    expect(ui).toContain("Favorites、Liked、Daily、Cloud、Download、Search 已移除能力阻塞卡");
    expect(ui).toContain("不向用户展示“评分”“分面”等内部字段文字");
    expect(ui).toContain("不伪造元数据");
    expect(section(1)).toContain("可独立选择的搜索范围");
  });

  it("插件能力只来自实时声明，不把声明当作实测", () => {
    const types = source("src/platform/android/online/plugin/types.ts");
    const whitelist = types.slice(
      types.indexOf("export const PLUGIN_ROUTABLE_FEATURES"),
      types.indexOf("as const satisfies readonly OnlineFeature[]"),
    );
    expect(whitelist).toContain("songUrl");
    expect(whitelist).not.toMatch(/["'](?:recommend|user|login|vip)["']/);
    const capabilities = source("src/platform/android/plugin-host/onlineCapabilities.ts");
    expect(capabilities).toContain('info.status.state !== "ready"');
    expect(capabilities).toContain("normalizeOnlineCapabilities");
    expect(source("shared/defaults/plugin-api.ts")).toContain("musicOnlineApi: 15_000");
    expect(section(4)).toContain("不是功能或质量保证");
    expect(section(4)).toContain("不宣称已打通某平台的会员、VIP");
    expect(section(4)).toContain("不是“已内置或已验收某插件的全部接口”");
  });

  it("musicOnlineApi 白名单与失败语义有源码依据", () => {
    const provider = source("src/platform/android/online/plugin/provider.ts");
    const labels: Record<string, string> = {
      qqmusic: "QQ 音乐",
      kugou: "酷狗音乐",
      kuwo: "酷我音乐",
      migu: "咪咕音乐",
    };
    for (const platform of Object.keys(labels)) {
      expect(provider).toContain(`${platform}: {`);
      expect(section(4)).toMatch(new RegExp(`\\|\\s*${labels[platform]}\\s*\\|`));
    }
    expect(provider).toContain('callOn(runtime, "musicOnlineApi"');
    expect(provider).toContain("if (lastFailure.status < 400) return lastFailure");
    expect(provider).toContain("PluginErrorCodes.REQUEST_TIMEOUT ? 504 : 502");
    expect(provider).toContain("需要已启用且声明了");
    expect(section(4)).toContain("15 秒");
    expect(section(4)).toContain("不把失败改写成空成功");
  });

  it("播放兜底只给实际就绪的 musicUrl 插件机会", () => {
    const audio = source("src/services/audioSource.ts");
    expect(audio).toContain('info.status.sources[pluginSource]?.actions.includes("musicUrl")');
    expect(audio).toContain("const pluginResolved = await resolveByPlugin");
    expect(audio).toContain("if (pluginResolved.ok) return pluginResolved");
    expect(source("src/services/download/source.ts")).toContain("resolved.ok && !resolved.isTrial");
    expect(section(4)).toContain("LX 仅提供 `musicUrl`");
    expect(section(4)).toContain("真实登录或授权始终由用户");
    expect(section(4)).toContain("不会自动登录、购买或获得会员授权");
  });

  it("通知栏翻译默认关闭，原文与译文双轨且原生回退原文", () => {
    expect(source("shared/defaults/settings.ts")).toContain(
      "notificationLyricShowTranslation: false",
    );
    expect(source("src/services/lyric/notificationTimeline.ts")).toContain(
      "showTranslation ? translated || words",
    );
    expect(source("src/composables/useNotificationLyric.ts")).toContain(
      "settings.system.system.notificationLyricShowTranslation === true",
    );
    const native = source(
      "android/app/src/main/java/com/splayer/next/plugins/SplayerPlayerPlugin.kt",
    );
    expect(native).toContain(
      "if (timeline.showTranslation) mark.translatedText.ifEmpty { mark.text } else mark.text",
    );
    expect(section(5)).toContain("默认 `false`");
    expect(section(5)).toContain("没有翻译时显示原文");
    expect(section(5)).toContain("子开关变化会重发当前行和预取窗口");
  });

  it("后台收藏契约对应持久意图、幂等重放与真实回滚，并区分单测和真机", () => {
    const native = source(
      "android/app/src/main/java/com/splayer/next/plugins/SplayerPlayerPlugin.kt",
    );
    const changes = source("android/app/src/main/java/com/splayer/next/plugins/FavoriteChanges.kt");
    const recovery = source("src/platform/android/adapters/favoriteRecovery.ts");
    expect(native).toContain("action == ACTION_TOGGLE_LIKE && toggleLikeFromNotification()");
    expect(native).toContain("val next = change.liked");
    expect(native).toContain(
      ".edit().putString(STATE_KEY, encodeFavoriteSnapshot(snapshot)).commit()",
    );
    expect(changes).toContain("pending?.liked ?: liked");
    expect(changes).toContain("sameTrack && revision < snapshot.revision");
    expect(changes).toContain("pending = pending");
    expect(recovery).toMatch(/ackFavoriteChanges\s*\(\s*\{\s*requestIds:\s*\[change\.requestId\]/);
    expect(recovery).toMatch(
      /rejectFavoriteChanges\s*\(\s*\{\s*requestIds:\s*\[change\.requestId\],\s*liked:\s*result\.actual/,
    );
    for (const fact of [
      "期望终态",
      "requestId",
      "不会重复翻转",
      "权威结果",
      "回滚",
      "保留意图",
      "真机通知栏实测",
    ]) {
      expect(section(6)).toContain(fact);
    }
    expect(section(6)).not.toMatch(/仍在收尾|已通过真机|不宣称已解决/);
    expect(section(8)).toContain("FavoriteChangesTest.kt");
    expect(section(8)).toContain("定向验证");
    expect(section(8)).toContain("新增 JS `favoriteRecovery.ts` 尚无独立单测");
  });

  it("引用源码与回归入口都存在", () => {
    const paths = [
      "android/app/src/main/java/com/splayer/next/PlatformLoginConfig.kt",
      "android/app/src/main/java/com/splayer/next/PlatformLoginActivity.kt",
      "android/app/src/main/java/com/splayer/next/PlatformLoginScripts.kt",
      "android/app/src/main/java/com/splayer/next/PlatformLoginFlowPolicy.kt",
      "android/app/src/main/java/com/splayer/next/PlatformLoginWebPolicy.kt",
      "android/app/src/main/java/com/splayer/next/plugins/SplayerPlayerPlugin.kt",
      "android/app/src/main/java/com/splayer/next/plugins/FavoriteChanges.kt",
      "android/app/src/test/java/com/splayer/next/plugins/FavoriteChangesTest.kt",
      "src/platform/android/online/platformAuth.ts",
      "src/platform/android/online/platformProfiles.ts",
      "src/platform/android/online/index.ts",
      "src/platform/android/adapters/favoriteRecovery.ts",
      "src/platform/android/adapters/playback.ts",
      "src/stores/library.ts",
      "src/platform/android/online/plugin/provider.ts",
      "src/platform/android/online/plugin/types.ts",
      "src/platform/android/plugin-host/onlineCapabilities.ts",
      "src/platform/online/accountSync.ts",
      "src/services/audioSource.ts",
      "src/services/download/source.ts",
      "src/services/songDisplayOnline.ts",
      "src/composables/useSongDisplay.ts",
      "src/composables/useNotificationLyric.ts",
      "src/services/lyric/notificationTimeline.ts",
      "src/settings/categories/lyric.ts",
      "shared/defaults/settings.ts",
      "shared/defaults/plugin-api.ts",
      "docs/platform-login-api-1.2.3.spec.ts",
    ];
    paths.forEach((path) => expect(existsSync(join(repoRoot, path)), path).toBe(true));
  });
});
