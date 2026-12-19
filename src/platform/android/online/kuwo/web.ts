/**
 * 酷我官方网页接口的匿名会话与签名
 *
 * 网页接口要求官方首页种下的 Hm_Iuvt Cookie，并从该 Cookie 生成 Secret 请求头。
 * Cookie 只从原生持久罐读取或在内存中短暂缓存，不写磁盘也不写入日志与错误体
 */

import { PlatformRequestError } from "../http";
import { httpPlugin } from "../../plugins/http";

/** 官方网页接口使用的桌面 UA */
export const KUWO_WEB_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";

/** 官方前端用于生成 Secret 的 Cookie 名 */
export const KUWO_ANON_COOKIE_NAME = "Hm_Iuvt_cdb524f42f23cer9b268564v7y735ewrq2324";

/** 官方首页，用于获取匿名 Cookie */
const HOME_URL = "https://www.kuwo.cn/";

/** 网页接口域名 */
const WEB_API_ORIGIN = "https://wapi.kuwo.cn";

/** 请求超时时间 */
const WEB_TIMEOUT_MS = 20000;

/** 内存 Cookie 缓存有效期 */
const COOKIE_TTL_MS = 10 * 60 * 1000;

/** 当前匿名 Cookie 的内存缓存 */
let cachedCookie: { value: string; expiresAt: number } | null = null;

/** 正在进行中的 Cookie 获取，并发请求共享 */
let pendingCookie: Promise<string> | null = null;

/**
 * 从 Cookie 串中读取指定名称的值
 * @param header - Cookie 请求头或 Set-Cookie 串
 * @param name - Cookie 名
 * @returns Cookie 值，不存在时为 undefined
 */
export const readCookieValue = (header: string, name: string): string | undefined => {
  for (const part of header.split(";")) {
    const index = part.indexOf("=");
    if (index <= 0) continue;
    if (part.slice(0, index).trim() === name) return part.slice(index + 1).trim() || undefined;
  }
  return undefined;
};

/**
 * 按官方前端算法生成 Secret 请求头
 * @param cookieValue - Hm_Iuvt Cookie 的值
 * @param cookieName - Cookie 名，缺省为官方匿名 Cookie
 * @returns 72 位十六进制字符串，Cookie 值过短时为 null
 */
export const computeKuwoSecret = (
  cookieValue: string,
  cookieName: string = KUWO_ANON_COOKIE_NAME,
): string | null => {
  if (!cookieValue) return null;
  let digits = "";
  for (let i = 0; i < cookieName.length; i++) digits += cookieName.charCodeAt(i).toString();
  const group = Math.floor(digits.length / 5);
  const multiplier = parseInt(
    digits.charAt(group) +
      digits.charAt(2 * group) +
      digits.charAt(3 * group) +
      digits.charAt(4 * group) +
      digits.charAt(5 * group),
    10,
  );
  const increment = Math.ceil(cookieName.length / 2);
  const modulus = Math.pow(2, 31) - 1;
  if (!(multiplier >= 2)) return null;
  const random = Math.round(1e9 * Math.random()) % 1e8;
  for (digits += random.toString(); digits.length > 10;) {
    digits = (
      parseInt(digits.substring(0, 10), 10) + parseInt(digits.substring(10), 10)
    ).toString();
  }
  digits = ((multiplier * Number(digits) + increment) % modulus).toString();
  let secret = "";
  for (let i = 0; i < cookieValue.length; i++) {
    const part = parseInt(
      String(cookieValue.charCodeAt(i) ^ Math.floor((Number(digits) / modulus) * 255)),
      10,
    );
    secret += part < 16 ? `0${part.toString(16)}` : part.toString(16);
    digits = ((multiplier * Number(digits) + increment) % modulus).toString();
  }
  let randomHex = random.toString(16);
  while (randomHex.length < 8) randomHex = `0${randomHex}`;
  return secret + randomHex;
};

/**
 * 从原生持久罐读取匿名 Cookie 值
 * @returns Cookie 值，原生插件不支持或没有该 Cookie 时为 undefined
 */
const readJarCookie = async (): Promise<string | undefined> => {
  if (!httpPlugin.getPlatformCookies) return undefined;
  try {
    const result = await httpPlugin.getPlatformCookies({ platform: "kuwo" });
    return result.cookie ? readCookieValue(result.cookie, KUWO_ANON_COOKIE_NAME) : undefined;
  } catch {
    return undefined;
  }
};

/**
 * 请求官方首页，让原生 CookieJar 获取匿名 Cookie
 * @returns Cookie 值，仍取不到时抛出平台错误
 */
const bootstrapCookie = async (): Promise<string> => {
  const response = await httpPlugin.request({
    url: HOME_URL,
    method: "GET",
    headers: { "User-Agent": KUWO_WEB_UA, Accept: "text/html,application/xhtml+xml" },
    timeoutMs: WEB_TIMEOUT_MS,
    useCookies: true,
  });
  if (response.status >= 400) {
    throw new PlatformRequestError(`酷我官方首页返回 ${response.status}`, response.status);
  }
  let value = await readJarCookie();
  if (!value && response.headers) {
    for (const [key, header] of Object.entries(response.headers)) {
      if (key.toLowerCase() !== "set-cookie") continue;
      value = readCookieValue(header, KUWO_ANON_COOKIE_NAME);
      if (value) break;
    }
  }
  if (!value) {
    throw new PlatformRequestError("酷我官方接口缺少匿名 Cookie，无法生成签名", 502);
  }
  return value;
};

/**
 * 获取匿名 Cookie，短时间内复用内存缓存
 * @param force - 是否忽略缓存重新读取或获取
 * @returns Cookie 值
 */
const getCookieValue = async (force: boolean): Promise<string> => {
  if (!force && cachedCookie && cachedCookie.expiresAt > Date.now()) return cachedCookie.value;
  if (pendingCookie) return pendingCookie;
  pendingCookie = (async () => {
    let value = force ? undefined : await readJarCookie();
    if (!value) value = await bootstrapCookie();
    cachedCookie = { value, expiresAt: Date.now() + COOKIE_TTL_MS };
    return value;
  })().finally(() => {
    pendingCookie = null;
  });
  return pendingCookie;
};

/**
 * 清理内存中的匿名 Cookie 缓存
 */
export const resetKuwoWebCookie = (): void => {
  cachedCookie = null;
};

/**
 * 把参数拼成网页接口要求的查询串
 * @param params - 业务参数
 * @returns 查询串，保留官方要求的空 from 参数
 */
const buildWebQuery = (params: Record<string, unknown>): string => {
  const entries: [string, string][] = [];
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null) continue;
    entries.push([key, String(value)]);
  }
  entries.push(["httpsStatus", "1"]);
  entries.push(["reqId", Math.random().toString(36).slice(2, 12)]);
  entries.push(["plat", "web_www"]);
  entries.push(["from", ""]);
  return entries
    .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`)
    .join("&");
};

/**
 * 调用需要 Secret 的酷我官方网页接口
 * @param path - 官方接口路径，形如 /api/www/music/musicInfo
 * @param params - 查询参数
 * @returns HTTP 状态码与官方响应体
 */
export const webGet = async (
  path: string,
  params: Record<string, unknown> = {},
): Promise<{ status: number; body: Record<string, unknown> }> => {
  for (let attempt = 0; attempt < 2; attempt++) {
    let cookieValue: string;
    try {
      cookieValue = await getCookieValue(attempt > 0);
    } catch (error) {
      if (error instanceof PlatformRequestError) throw error;
      throw new PlatformRequestError("酷我官方接口匿名 Cookie 获取失败", 502);
    }
    const secret = computeKuwoSecret(cookieValue);
    if (!secret) throw new PlatformRequestError("酷我官方接口 Cookie 无效", 502);
    const query = buildWebQuery(params);
    const response = await httpPlugin.request({
      url: `${WEB_API_ORIGIN}${path}?${query}`,
      method: "GET",
      headers: {
        "User-Agent": KUWO_WEB_UA,
        Referer: "https://www.kuwo.cn/",
        Cookie: `${KUWO_ANON_COOKIE_NAME}=${cookieValue}`,
        csrf: cookieValue,
        Secret: secret,
      },
      timeoutMs: WEB_TIMEOUT_MS,
      useCookies: true,
    });
    if (response.status >= 400) {
      throw new PlatformRequestError(`酷我官方接口返回 ${response.status}`, response.status);
    }
    let body: Record<string, unknown>;
    try {
      const parsed = JSON.parse(response.body ?? "") as unknown;
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        throw new Error("响应不是对象");
      }
      body = parsed as Record<string, unknown>;
    } catch {
      throw new PlatformRequestError("酷我官方接口响应不是合法 JSON", response.status, {
        text: (response.body ?? "").slice(0, 200),
      });
    }
    if (Number(body.code) === 200) return { status: response.status, body };
    if (attempt === 0 && (Number(body.code) !== 200 || !body.code)) {
      resetKuwoWebCookie();
      continue;
    }
    const message =
      (typeof body.message === "string" && body.message) ||
      (typeof body.msg === "string" && body.msg) ||
      `酷我官方接口返回错误码 ${String(body.code)}`;
    throw new PlatformRequestError(message, response.status >= 400 ? response.status : 502, {
      code: body.code,
    });
  }
  throw new PlatformRequestError("酷我官方接口签名校验失败", 502);
};
