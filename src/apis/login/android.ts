import { fetchAndroidPlatformProfile } from "@/platform/android/online/platformAuth";
import type { Platform } from "@shared/types/platform";
import type { PlatformAccountAdapter } from "./platform";

/** 经 Android 原生持久 cookie 罐查询平台账号 */
const fetchAndroidProfile = (platform: Platform) => fetchAndroidPlatformProfile(platform);

/** 打开 Android 原生官方网页登录 */
const openAndroidWebLogin = async (platform: Platform): Promise<boolean> => {
  const result = await window.api.apis.openLoginWeb(platform);
  return result.ok === true;
};

/** 写入 Android 原生持久 cookie 罐 */
const setAndroidCookie = async (platform: Platform, cookie: string): Promise<boolean> => {
  const result = await window.api.apis.setCookie(platform, cookie);
  return result.ok === true;
};

/** Android 五个音源平台的账号入口 */
export const androidPlatformAccountAdapters: Record<Platform, PlatformAccountAdapter> = {
  netease: {
    displayNameKey: "settings.platformLogin.platform.netease",
    userIdLabel: "UID",
    fetchProfile: () => fetchAndroidProfile("netease"),
    logout: () => window.api.apis.clearSession("netease"),
    openWebLogin: () => openAndroidWebLogin("netease"),
    setCookie: (cookie) => setAndroidCookie("netease", cookie),
  },
  qqmusic: {
    displayNameKey: "settings.platformLogin.platform.qqmusic",
    userIdLabel: "UIN",
    fetchProfile: () => fetchAndroidProfile("qqmusic"),
    logout: () => window.api.apis.clearSession("qqmusic"),
    openWebLogin: () => openAndroidWebLogin("qqmusic"),
    setCookie: (cookie) => setAndroidCookie("qqmusic", cookie),
  },
  kugou: {
    displayNameKey: "settings.platformLogin.platform.kugou",
    userIdLabel: "ID",
    fetchProfile: () => fetchAndroidProfile("kugou"),
    logout: () => window.api.apis.clearSession("kugou"),
    openWebLogin: () => openAndroidWebLogin("kugou"),
    setCookie: (cookie) => setAndroidCookie("kugou", cookie),
  },
  kuwo: {
    displayNameKey: "settings.platformLogin.platform.kuwo",
    userIdLabel: "UID",
    fetchProfile: () => fetchAndroidProfile("kuwo"),
    logout: () => window.api.apis.clearSession("kuwo"),
    openWebLogin: () => openAndroidWebLogin("kuwo"),
    setCookie: (cookie) => setAndroidCookie("kuwo", cookie),
  },
  migu: {
    displayNameKey: "settings.platformLogin.platform.migu",
    userIdLabel: "UID",
    fetchProfile: () => fetchAndroidProfile("migu"),
    logout: () => window.api.apis.clearSession("migu"),
    openWebLogin: () => openAndroidWebLogin("migu"),
    setCookie: (cookie) => setAndroidCookie("migu", cookie),
  },
};
