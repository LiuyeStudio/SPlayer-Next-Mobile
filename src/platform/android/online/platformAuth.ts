/**
 * Android 网易云账号登录、cookie 写入与登出入口
 *
 * 网页登录只记录用户明确点击完成后，原生持久罐中落在官方登录域的 cookie；
 * 退出时只清目标平台，不触碰同域下其他应用的会话
 */

import type { ApiPlatform } from "@shared/types/apis";
import type { PlatformProfile } from "@shared/types/platform";
import {
  normalizeNativePlatformLoginResult,
  type NativePlatformLoginResult,
  type PlatformLoginReason,
  type PlatformLoginStatus,
} from "@shared/types/platformLogin";
import { httpPlugin } from "../plugins/http";
import { clearCookieMirror, syncCookieMirror } from "./netease/session";
import { LOGIN_ERROR } from "./login-errors";
import { fetchPlatformProfile } from "./platformProfiles";

/** 登录失败返回，detail 仅供诊断，message 为原生提供的脱敏展示文案，均不携带 cookie 值 */
export type PlatformLoginFailure = {
  ok: false;
  error: string;
  detail?: string;
  /** 原生网页登录终态 */
  status?: PlatformLoginStatus;
  /** 原生原因码 */
  reason?: PlatformLoginReason;
  /** 原生脱敏可展示文案 */
  message?: string;
};

/** 登录成功或失败 */
export type PlatformLoginResult = { ok: true } | PlatformLoginFailure;

/** 网易云官方持久罐作用域 */
const SESSION_COOKIE_DOMAIN: Record<"netease", string> = {
  netease: "163.com",
};

/** 网易云网页登录后补写 weapi 域，保证加密接口也能读取会话 */
const NETEASE_LOGIN_COOKIE_URL = "https://music.163.com/weapi";

/** 等待服务端完成会话建立的重试次数与间隔 */
const VERIFY_ATTEMPTS = 6;
const VERIFY_INTERVAL_MS = 700;

/** 取异常说明 */
const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/**
 * 把原生文案规整为单行、限长的展示文本
 * @param value - 原生回传的脱敏文案
 * @returns 可展示的文本，空值返回空串
 */
const loginMessage = (value: unknown): string => {
  const text = String(value ?? "")
    .replace(/[\r\n\t]+/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim();
  return text.length > 160 ? `${text.slice(0, 160)}…` : text;
};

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

/**
 * 校验平台凭据名值是否足以发起官方账号请求
 * @param cookies - 已解析的 cookie 名值
 * @returns 缺少关键凭据时返回原因
 */
const credentialIssue = (cookies: Record<string, string>): string | null =>
  cookies.MUSIC_U ? null : "cookie 缺少 MUSIC_U";

/**
 * 将原生网页登录终态转换为界面使用的失败结果
 * @param outcome - 已归一化的原生终态
 * @returns 携带终态与原因码的失败结果；仅在不符合成功条件时调用
 */
const failureFromOutcome = (outcome: NativePlatformLoginResult): PlatformLoginFailure => {
  const status: PlatformLoginStatus = outcome.status ?? "error";
  const reason: PlatformLoginReason =
    outcome.reason ??
    (status === "canceled"
      ? "user-canceled"
      : status === "timeout"
        ? "login-timeout"
        : status === "unsupported"
          ? "unsupported-platform"
          : status === "success"
            ? "completed"
            : "bridge-error");
  const message = loginMessage(outcome.message);
  const base = { status, reason, ...(message ? { message } : {}) };
  switch (status) {
    case "canceled":
      return { ok: false, error: LOGIN_ERROR.canceled, ...base };
    case "timeout":
      return { ok: false, error: LOGIN_ERROR.network, detail: "平台网页登录超时", ...base };
    case "unsupported":
      return { ok: false, error: LOGIN_ERROR.unsupported, ...base };
    case "success":
      return {
        ok: false,
        error: LOGIN_ERROR.noCredential,
        detail: "平台登录页未回传凭据",
        ...base,
      };
    default:
      if (reason === "credential-missing") {
        return { ok: false, error: LOGIN_ERROR.noCredential, ...base };
      }
      if (reason === "webview-unavailable" || reason === "unsupported-platform") {
        return { ok: false, error: LOGIN_ERROR.unsupported, ...base };
      }
      return { ok: false, error: LOGIN_ERROR.network, detail: "平台网页登录失败", ...base };
  }
};

/**
 * 清理目标平台的登录态
 *
 * 原生 WebView 与 OkHttp 持久罐都要清，确保下一次打开登录页不会复用旧账号
 * @param platform - 音源平台
 */
export const clearPlatformSession = async (platform: ApiPlatform): Promise<void> => {
  if (platform !== "netease") {
    throw new Error(`Android 仅支持网易云音乐登录，不支持清理 ${platform} 会话`);
  }
  if (platform === "netease") clearCookieMirror();
  let nativeError: unknown = null;
  if (httpPlugin.clearPlatformSession) {
    try {
      await httpPlugin.clearPlatformSession({ platform });
    } catch (error) {
      nativeError = error;
    }
  }
  let cookieError: unknown = null;
  try {
    await httpPlugin.clearCookies({ domain: SESSION_COOKIE_DOMAIN[platform] });
  } catch (error) {
    cookieError = error;
  }
  // 两边都必须清理，优先报告原生登录态清理失败
  if (nativeError) throw nativeError;
  if (cookieError) throw cookieError;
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
  if (platform !== "netease") return null;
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
  if (platform !== "netease") {
    return {
      ok: false,
      error: LOGIN_ERROR.unsupported,
      detail: `Android 仅支持网易云音乐登录，不支持 ${platform} 网页登录`,
      status: "unsupported",
      reason: "unsupported-platform",
    };
  }
  try {
    await clearPlatformSession(platform);
  } catch (error) {
    return {
      ok: false,
      error: LOGIN_ERROR.network,
      detail: errorMessage(error),
      status: "error",
      reason: "bridge-error",
    };
  }
  let opened: NativePlatformLoginResult;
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
    return {
      ok: false,
      error: LOGIN_ERROR.network,
      detail: errorMessage(error),
      status: "error",
      reason: "bridge-error",
    };
  }
  const outcome = normalizeNativePlatformLoginResult(opened);
  if (outcome.status !== "success") return failureFromOutcome(outcome);
  const cookie = String(outcome.cookie ?? "").trim();
  if (!cookie) {
    await clearPlatformSession(platform).catch((error) => {
      console.warn(`[${platform}] 清理未回传凭据的会话失败`, errorMessage(error));
    });
    return {
      ok: false,
      error: LOGIN_ERROR.noCredential,
      detail: "平台登录页未回传凭据",
      status: "error",
      reason: "credential-missing",
    };
  }
  const cookies = parsePlatformCookies(cookie);
  const issue = credentialIssue(cookies);
  if (issue) {
    await clearPlatformSession(platform).catch((error) => {
      console.warn(`[${platform}] 清理无效凭据失败`, errorMessage(error));
    });
    return {
      ok: false,
      error: LOGIN_ERROR.noCredential,
      detail: issue,
      status: "error",
      reason: "credential-missing",
    };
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
  if (platform !== "netease") {
    return {
      ok: false,
      error: LOGIN_ERROR.unsupported,
      detail: `Android 仅支持网易云音乐登录，不支持 ${platform} cookie 写入`,
      status: "unsupported",
      reason: "unsupported-platform",
    };
  }
  const cookie = String(raw ?? "").trim();
  const cookies = parsePlatformCookies(cookie);
  const issue = credentialIssue(cookies);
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
