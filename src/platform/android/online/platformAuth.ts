/**
 * Android 五平台账号登录、cookie 写入与登出入口
 *
 * 网页登录只记录用户明确点击完成后，原生持久罐中落在官方登录域的 cookie；
 * 退出时只清目标平台，不触碰同域下其他应用的会话
 */

import type { ApiPlatform } from "@shared/types/apis";
import type { PlatformProfile } from "@shared/types/platform";
import { httpPlugin, type NeteaseLoginResult } from "../plugins/http";
import { clearCookieMirror, syncCookieMirror } from "./netease/session";
import { LOGIN_ERROR } from "./login-errors";
import { fetchPlatformProfile } from "./platformProfiles";

/** 登录失败返回，detail 仅供诊断，不携带 cookie 值 */
export type PlatformLoginFailure = { ok: false; error: string; detail?: string };

/** 登录成功或失败 */
export type PlatformLoginResult = { ok: true } | PlatformLoginFailure;

/** 各平台官方持久罐作用域 */
const SESSION_COOKIE_DOMAIN: Record<ApiPlatform, string> = {
  netease: "163.com",
  qqmusic: "qq.com",
  kugou: "kugou.com",
  kuwo: "kuwo.cn",
  migu: "migu.cn",
};

/** 网易云网页登录后补写 weapi 域，保证加密接口也能读取会话 */
const NETEASE_LOGIN_COOKIE_URL = "https://music.163.com/weapi";

/** 等待服务端完成会话建立的重试次数与间隔 */
const VERIFY_ATTEMPTS = 6;
const VERIFY_INTERVAL_MS = 700;

/** 已具备可核实官方账号接口的平台，酷我网页仅下发资料字段，无法验证会话有效性 */
const VERIFIABLE_PLATFORMS: ReadonlySet<ApiPlatform> = new Set([
  "netease",
  "qqmusic",
  "kugou",
  "migu",
]);

/** 取异常说明 */
const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/**
 * 解析用户粘贴或原生回传的 cookie 串
 * @param raw - 可能带 Cookie: 前缀的 cookie 串
 * @returns 名称到值的有序字典
 */
export const parsePlatformCookies = (raw: string): Record<string, string> => {
  const text = raw.trim().replace(/^cookie\s*:\s*/i, "");
  const result: Record<string, string> = {};
  for (const segment of text.split(";")) {
    const separator = segment.indexOf("=");
    if (separator <= 0) continue;
    const name = segment.slice(0, separator).trim();
    const value = segment
      .slice(separator + 1)
      .trim()
      .replace(/^"|"$/g, "");
    if (name && value) result[name] = value;
  }
  return result;
};

/** 取首个非空字段 */
const first = (cookies: Record<string, string>, names: string[]): string => {
  for (const name of names) {
    if (cookies[name]) return cookies[name];
  }
  return "";
};

/**
 * 校验平台凭据名值是否足以发起官方账号请求
 * @param platform - 音源平台
 * @param cookies - 已解析的 cookie 名值
 * @returns 缺少关键凭据时返回原因
 */
const credentialIssue = (platform: ApiPlatform, cookies: Record<string, string>): string | null => {
  switch (platform) {
    case "netease":
      return cookies.MUSIC_U ? null : "cookie 缺少 MUSIC_U";
    case "qqmusic": {
      const uin = first(cookies, ["uin", "p_uin", "wxuin", "luin"]).replace(/^o/, "");
      const hasKey = Boolean(
        first(cookies, ["qm_keyst", "qqmusic_key", "qqmusic_key_hq", "p_skey", "skey", "pskey"]),
      );
      return /^\d+$/.test(uin) && Number(uin) > 0 && hasKey
        ? null
        : "cookie 缺少有效的 uin 或音乐登录密钥";
    }
    case "kugou": {
      const token = first(cookies, ["token", "t", "KuGouToken", "kugou_token"]);
      const userId = first(cookies, ["userid", "userId", "uid"]);
      return token && /^\d+$/.test(userId) && Number(userId) > 0
        ? null
        : "cookie 缺少有效的 token 或 userid";
    }
    case "kuwo":
      return cookies.userid && first(cookies, ["sid", "websid"])
        ? null
        : "cookie 缺少有效的 userid 或 sid";
    case "migu":
      return cookies.pacmtoken ? null : "cookie 缺少 pacmtoken";
  }
};

/**
 * 清理目标平台的登录态
 *
 * 原生 WebView 与 OkHttp 持久罐都要清，确保下一次打开登录页不会复用旧账号
 * @param platform - 音源平台
 */
export const clearPlatformSession = async (platform: ApiPlatform): Promise<void> => {
  if (platform === "netease") clearCookieMirror();
  let nativeError: unknown = null;
  if (httpPlugin.clearPlatformSession) {
    try {
      await httpPlugin.clearPlatformSession({ platform });
    } catch (error) {
      nativeError = error;
    }
  }
  try {
    await httpPlugin.clearCookies({ domain: SESSION_COOKIE_DOMAIN[platform] });
  } finally {
    if (nativeError) throw nativeError;
  }
};

/**
 * 等官方账号接口确认网页登录已建立
 * @param platform - 音源平台
 * @returns 已登录、明确未登录或全部探测异常
 */
const verifyPlatformLogin = async (
  platform: ApiPlatform,
): Promise<"logged-in" | "anonymous" | "unknown"> => {
  let answered = false;
  for (let attempt = 0; attempt < VERIFY_ATTEMPTS; attempt += 1) {
    try {
      const profile = await fetchPlatformProfile(platform);
      if (profile) return "logged-in";
      answered = true;
    } catch (error) {
      console.warn(`[${platform}] 登录态探测失败`, errorMessage(error));
    }
    if (attempt < VERIFY_ATTEMPTS - 1) {
      await new Promise((resolve) => setTimeout(resolve, VERIFY_INTERVAL_MS));
    }
  }
  return answered ? "anonymous" : "unknown";
};

/**
 * 使用官方持久 cookie 查询当前账号
 * @param platform - 音源平台
 * @returns 已登录资料；未登录或接口异常返回 null，供账号卡片展示
 */
export const fetchAndroidPlatformProfile = async (
  platform: ApiPlatform,
): Promise<PlatformProfile | null> => {
  try {
    return await fetchPlatformProfile(platform);
  } catch (error) {
    console.warn(`[${platform}] 获取账号资料失败`, errorMessage(error));
    return null;
  }
};

/**
 * 打开平台官方网页登录并验证 cookie
 * @param platform - 音源平台
 * @returns 登录是否成功；失败返回稳定错误码与诊断说明
 */
export const openPlatformLogin = async (platform: ApiPlatform): Promise<PlatformLoginResult> => {
  if (!VERIFIABLE_PLATFORMS.has(platform)) {
    return {
      ok: false,
      error: LOGIN_ERROR.unsupported,
      detail: `${platform} 暂缺少可核实的官方登录态验证接口`,
    };
  }
  try {
    await clearPlatformSession(platform);
  } catch (error) {
    return { ok: false, error: LOGIN_ERROR.network, detail: errorMessage(error) };
  }
  let opened: NeteaseLoginResult;
  try {
    if (httpPlugin.openPlatformLogin) {
      opened = await httpPlugin.openPlatformLogin({ platform });
    } else if (platform === "netease") {
      opened = await httpPlugin.openNeteaseLogin();
    } else {
      return {
        ok: false,
        error: LOGIN_ERROR.unsupported,
        detail: `当前客户端尚未提供 ${platform} 官方网页登录`,
      };
    }
  } catch (error) {
    return { ok: false, error: LOGIN_ERROR.network, detail: errorMessage(error) };
  }
  if (opened?.canceled) return { ok: false, error: LOGIN_ERROR.canceled };
  const cookie = String(opened?.cookie ?? "").trim();
  if (!cookie) return { ok: false, error: LOGIN_ERROR.noCredential };
  const cookies = parsePlatformCookies(cookie);
  const issue = credentialIssue(platform, cookies);
  if (issue) {
    await clearPlatformSession(platform).catch((error) => {
      console.warn(`[${platform}] 清理无效凭据失败`, errorMessage(error));
    });
    return { ok: false, error: LOGIN_ERROR.noCredential, detail: issue };
  }
  if (platform === "netease") {
    syncCookieMirror(cookie.split(";"));
    try {
      await httpPlugin.setCookies({ url: NETEASE_LOGIN_COOKIE_URL, cookie });
    } catch (error) {
      return { ok: false, error: LOGIN_ERROR.storage, detail: errorMessage(error) };
    }
  }
  const verified = await verifyPlatformLogin(platform);
  if (verified !== "logged-in") {
    console.warn(`[${platform}] 网页登录凭据未通过官方账号接口验证`);
    await clearPlatformSession(platform).catch((error) => {
      console.warn(`[${platform}] 清理未验证凭据失败`, errorMessage(error));
    });
    if (verified === "unknown") {
      return {
        ok: false,
        error: LOGIN_ERROR.network,
        detail: `${platform} 官方账号接口暂不可用，无法确认登录态`,
      };
    }
    return { ok: false, error: LOGIN_ERROR.verifyFailed };
  }
  return { ok: true };
};

/**
 * 将手动粘贴的 cookie 写入对应平台官方域
 * @param platform - 音源平台
 * @param raw - 用户提供的 cookie 串
 * @returns 写入结果
 */
export const setPlatformCookie = async (
  platform: ApiPlatform,
  raw: string,
): Promise<PlatformLoginResult> => {
  if (!VERIFIABLE_PLATFORMS.has(platform)) {
    return {
      ok: false,
      error: LOGIN_ERROR.unsupported,
      detail: `${platform} 暂缺少可核实的官方登录态验证接口`,
    };
  }
  const cookie = String(raw ?? "").trim();
  const cookies = parsePlatformCookies(cookie);
  const issue = credentialIssue(platform, cookies);
  if (issue) return { ok: false, error: LOGIN_ERROR.noCredential, detail: issue };
  try {
    if (platform === "netease" && !httpPlugin.setPlatformCookies) {
      await httpPlugin.setCookies({ url: NETEASE_LOGIN_COOKIE_URL, cookie });
    } else if (httpPlugin.setPlatformCookies) {
      await httpPlugin.setPlatformCookies({ platform, cookie });
    } else {
      return {
        ok: false,
        error: LOGIN_ERROR.unsupported,
        detail: `当前客户端尚未提供 ${platform} cookie 写入`,
      };
    }
    if (platform === "netease") syncCookieMirror(cookie.split(";"));
    const verified = await verifyPlatformLogin(platform);
    if (verified === "logged-in") return { ok: true };
    await clearPlatformSession(platform).catch((error) => {
      console.warn(`[${platform}] 清理未验证的手动凭据失败`, errorMessage(error));
    });
    if (verified === "unknown") {
      return {
        ok: false,
        error: LOGIN_ERROR.network,
        detail: `${platform} 官方账号接口暂不可用，无法确认登录态`,
      };
    }
    return { ok: false, error: LOGIN_ERROR.verifyFailed };
  } catch (error) {
    return { ok: false, error: LOGIN_ERROR.storage, detail: errorMessage(error) };
  }
};
