import { fetchAndroidPlatformProfile } from "@/platform/android/online/platformAuth";
import { LOGIN_ERROR } from "@/platform/android/online/login-errors";
import type { Platform } from "@shared/types/platform";
import type { PlatformLoginReason, PlatformLoginStatus } from "@shared/types/platformLogin";
import type { PlatformAccountAdapter, PlatformLoginFeedback } from "./platform";

/** window.api 的登录返回已在共享类型中固定，这里承接原生新增的可选终态字段 */
interface AndroidLoginResult {
  ok: boolean;
  error?: string;
  detail?: string;
  status?: PlatformLoginStatus;
  reason?: PlatformLoginReason;
  message?: string;
}

/** 经 Android 原生持久 cookie 罐查询平台账号 */
const fetchAndroidProfile = (platform: Platform) => fetchAndroidPlatformProfile(platform);

/** 把桥接异常转换为稳定失败反馈 */
const bridgeFailure = (error: unknown): PlatformLoginFeedback => ({
  ok: false,
  error: LOGIN_ERROR.network,
  detail: error instanceof Error ? error.message : String(error),
  status: "error",
  reason: "bridge-error",
});

/**
 * 打开 Android 原生官方网页登录并返回完整终态
 * @param platform - 音源平台
 * @returns 成功或带终态、原因码、脱敏文案的失败反馈
 */
export const openAndroidWebLoginDetailed = async (
  platform: Platform,
): Promise<PlatformLoginFeedback> => {
  try {
    const result: AndroidLoginResult = await window.api.apis.openLoginWeb(platform);
    return result.ok === true ? { ok: true } : result;
  } catch (error) {
    return bridgeFailure(error);
  }
};

/** 打开 Android 原生官方网页登录 */
const openAndroidWebLogin = async (platform: Platform): Promise<boolean> =>
  (await openAndroidWebLoginDetailed(platform)).ok;

/**
 * 写入手动 Cookie 到 Android 原生持久 cookie 罐并返回完整反馈
 * @param platform - 音源平台
 * @param cookie - 用户提供的 Cookie 串
 * @returns 成功或带原因码的失败反馈
 */
export const setAndroidCookieDetailed = async (
  platform: Platform,
  cookie: string,
): Promise<PlatformLoginFeedback> => {
  try {
    const result: AndroidLoginResult = await window.api.apis.setCookie(platform, cookie);
    return result.ok === true ? { ok: true } : result;
  } catch (error) {
    return bridgeFailure(error);
  }
};

/** 写入 Android 原生持久 cookie 罐 */
const setAndroidCookie = async (platform: Platform, cookie: string): Promise<boolean> =>
  (await setAndroidCookieDetailed(platform, cookie)).ok;

/** Android 五个音源平台的账号入口 */
export const androidPlatformAccountAdapters: Record<Platform, PlatformAccountAdapter> = {
  netease: {
    displayNameKey: "settings.platformLogin.platform.netease",
    userIdLabel: "UID",
    fetchProfile: () => fetchAndroidProfile("netease"),
    logout: () => window.api.apis.clearSession("netease"),
    openWebLogin: () => openAndroidWebLogin("netease"),
    openWebLoginDetailed: () => openAndroidWebLoginDetailed("netease"),
    setCookie: (cookie) => setAndroidCookie("netease", cookie),
    setCookieDetailed: (cookie) => setAndroidCookieDetailed("netease", cookie),
  },
  qqmusic: {
    displayNameKey: "settings.platformLogin.platform.qqmusic",
    userIdLabel: "UIN",
    fetchProfile: () => fetchAndroidProfile("qqmusic"),
    logout: () => window.api.apis.clearSession("qqmusic"),
    openWebLogin: () => openAndroidWebLogin("qqmusic"),
    openWebLoginDetailed: () => openAndroidWebLoginDetailed("qqmusic"),
    setCookie: (cookie) => setAndroidCookie("qqmusic", cookie),
    setCookieDetailed: (cookie) => setAndroidCookieDetailed("qqmusic", cookie),
  },
  kugou: {
    displayNameKey: "settings.platformLogin.platform.kugou",
    userIdLabel: "ID",
    fetchProfile: () => fetchAndroidProfile("kugou"),
    logout: () => window.api.apis.clearSession("kugou"),
    openWebLogin: () => openAndroidWebLogin("kugou"),
    openWebLoginDetailed: () => openAndroidWebLoginDetailed("kugou"),
    setCookie: (cookie) => setAndroidCookie("kugou", cookie),
    setCookieDetailed: (cookie) => setAndroidCookieDetailed("kugou", cookie),
  },
  kuwo: {
    displayNameKey: "settings.platformLogin.platform.kuwo",
    userIdLabel: "UID",
    fetchProfile: () => fetchAndroidProfile("kuwo"),
    logout: () => window.api.apis.clearSession("kuwo"),
    openWebLogin: () => openAndroidWebLogin("kuwo"),
    openWebLoginDetailed: () => openAndroidWebLoginDetailed("kuwo"),
    setCookie: (cookie) => setAndroidCookie("kuwo", cookie),
    setCookieDetailed: (cookie) => setAndroidCookieDetailed("kuwo", cookie),
    localCredentialOnly: true,
  },
  migu: {
    displayNameKey: "settings.platformLogin.platform.migu",
    userIdLabel: "UID",
    fetchProfile: () => fetchAndroidProfile("migu"),
    logout: () => window.api.apis.clearSession("migu"),
    openWebLogin: () => openAndroidWebLogin("migu"),
    openWebLoginDetailed: () => openAndroidWebLoginDetailed("migu"),
    setCookie: (cookie) => setAndroidCookie("migu", cookie),
    setCookieDetailed: (cookie) => setAndroidCookieDetailed("migu", cookie),
  },
};
