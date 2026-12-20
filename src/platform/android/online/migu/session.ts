/**
 * 咪咕个性化接口的登录会话
 *
 * 推荐接口在缺少 pacmtoken 时仍可能返回成功与空列表，因此必须在请求前读取
 * 原生持久罐并拒绝匿名调用；响应轮换的凭据写回同一 HttpClient 的作用域
 */

import { httpPlugin } from "../../plugins/http";
import { PlatformRequestError, type PlatformResponse } from "../http";
import { safeErrorSummary } from "../safeLog";

/** 个性化推荐接口的官方主机 */
const MIGU_RECOMMEND_ORIGIN = "https://app.c.nf.migu.cn";

/** 响应轮换凭据的原生兜底写回作用域，与登录 Cookie 的 migu.cn 域一致 */
const MIGU_COOKIE_SCOPE = "https://migu.cn/";

/** 与在线平台适配器一致的请求超时 */
const REQUEST_TIMEOUT_MS = 20000;

/** 原生 HTTP 插件的移动端 UA，匿名实测该系列接口可识别此客户端 */
const MIGU_USER_AGENT =
  "Mozilla/5.0 (Linux; U; Android 11.0.0; zh-cn; MI 11 Build/OPR1.170623.032) " +
  "AppleWebKit/534.30 (KHTML, like Gecko) Version/4.0 Mobile Safari/534.30";

/** 咪咕未登录或会话失效时展示的说明 */
export const MIGU_LOGIN_REQUIRED_MESSAGE = "咪咕音乐需要登录后才能获取个性化推荐";

/** 缺少或失效的登录态；与通用业务失败分开，界面据此引导登录 */
export class MiguRecommendAuthError extends PlatformRequestError {
  /**
   * @param body - 服务端未登录响应或本地会话缺失的稳定错误体
   */
  constructor(body: Record<string, unknown>) {
    super(MIGU_LOGIN_REQUIRED_MESSAGE, 401, body);
    this.name = "MiguRecommendAuthError";
  }
}

/** 去掉 Cookie 引号并拒绝不能进入请求头的值 */
const cookieValue = (value: string): string => {
  const text = value.trim().replace(/^"|"$/g, "");
  return /[\r\n;]/.test(text) ? "" : text;
};

/**
 * 从原生持久罐回传的 cookie 串中读取 pacmtoken
 * @param raw - 分号分隔的 cookie 串，同名条目以后出现的为准
 * @returns 凭据值；不存在或值不可发送时返回空串
 */
export const readMiguPacmtoken = (raw: string): string => {
  let token = "";
  for (const segment of raw.split(";")) {
    const separator = segment.indexOf("=");
    if (separator <= 0 || segment.slice(0, separator).trim() !== "pacmtoken") continue;
    const value = cookieValue(segment.slice(separator + 1));
    if (value) token = value;
  }
  return token;
};

/**
 * 从响应头提取轮换后的 pacmtoken
 *
 * 原生层把同名 Set-Cookie 用逗号连接，Expires 日期里也含逗号，不能按逗号整体拆分。
 * 只匹配 pacmtoken 的第一个 name=value，忽略 Path、HttpOnly、Expires 等属性
 * @param headers - 原生 HTTP 插件返回的响应头
 * @returns 新的非空凭据；未轮换、删除凭据或值不可发送时返回空串
 */
export const parseRotatedMiguPacmtoken = (headers?: Record<string, string>): string => {
  if (!headers) return "";
  let token = "";
  for (const [name, raw] of Object.entries(headers)) {
    if (name.toLowerCase() !== "set-cookie" || typeof raw !== "string") continue;
    if (/[\r\n]/.test(raw)) continue;
    // 合并后的头无法可靠归属删除属性；只要含显式删除信号就交给原生 CookieJar 处理
    if (
      /(?:^|[;,]\s*)max-age\s*=\s*(?:0\b|-\d+)/i.test(raw) ||
      /(?:^|[;,]\s*)expires\s*=\s*thu,\s*01[\s-]+jan[\s-]+1970/i.test(raw)
    ) {
      continue;
    }
    const pattern = /(?:^|[;,]\s*)pacmtoken=([^;,\r\n]*)/gi;
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(raw))) {
      const value = cookieValue(match[1]);
      if (value) token = value;
    }
  }
  return token;
};

/**
 * 读取当前咪咕账号的 pacmtoken
 * @returns 有效名值；未登录或当前原生客户端不支持读取时返回空串
 */
export const getMiguPacmtoken = async (): Promise<string> => {
  if (!httpPlugin.getPlatformCookies) return "";
  const session = await httpPlugin.getPlatformCookies({ platform: "migu" });
  return readMiguPacmtoken(session.cookie ?? "");
};

/**
 * 在原生持久罐未确认轮换值时兜底写回，失败不覆盖本次已成功的数据
 * @param token - 响应头中的新凭据
 */
const persistRotatedToken = async (token: string): Promise<void> => {
  try {
    await httpPlugin.setCookies({
      url: MIGU_COOKIE_SCOPE,
      cookie: `pacmtoken=${token}`,
    });
  } catch (error) {
    // 原生 CookieJar 已先保存响应的 Set-Cookie，这里只是处理宿主返回头不完整的兜底
    console.warn("[migu] 写入轮换凭据失败", safeErrorSummary(error));
  }
};

/**
 * 读取响应中的业务码与说明
 * @param body - 已解析的 JSON 对象
 * @returns 业务码与展示说明
 */
const businessIssue = (body: Record<string, unknown>): { code: string; info: string } => {
  const rawCode = body.code;
  const code = typeof rawCode === "string" || typeof rawCode === "number" ? String(rawCode) : "";
  const info = [body.info, body.msg, body.message, body.userMsg].find(
    (value): value is string => typeof value === "string" && value.trim().length > 0,
  );
  return { code, info: info?.slice(0, 200) ?? "" };
};

/**
 * 判断业务错误是否表示登录态缺失或失效
 * @param issue - 响应中的业务码与说明
 * @returns 是否应作为未登录错误交给界面
 */
const isLoginFailure = (issue: { code: string; info: string }): boolean =>
  issue.code === "290001" ||
  /(?:请先登录|未登录|登录(?:已)?(?:失效|过期)|token(?:已)?(?:失效|过期|无效))/i.test(issue.info);

/**
 * 携带持久登录态请求咪咕个性化接口
 *
 * 每次请求重新读取原生 CookieJar，支持账号切换与上一次响应轮换；请求成功后
 * 优先依赖原生层自动保存 Set-Cookie，并把响应头中明确出现的新 pacmtoken 再写回
 * @param path - 以 `/` 开头的官方主机路径与查询串
 * @returns 原始成功响应，保留业务码与 data 供各推荐入口映射
 */
export const requestMiguPersonalized = async (path: string): Promise<PlatformResponse> => {
  const url = `${MIGU_RECOMMEND_ORIGIN}${path}`;
  const token = await getMiguPacmtoken();
  if (!token) {
    throw new MiguRecommendAuthError({ code: "290001", info: "请先登录" });
  }
  const response = await httpPlugin.request({
    url,
    method: "GET",
    headers: {
      "User-Agent": MIGU_USER_AGENT,
      Accept: "application/json",
      Cookie: `pacmtoken=${token}`,
    },
    timeoutMs: REQUEST_TIMEOUT_MS,
    useCookies: true,
  });
  let body: Record<string, unknown>;
  try {
    const parsed = JSON.parse(response.body) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
      throw new Error("响应不是对象");
    body = parsed as Record<string, unknown>;
  } catch {
    if (response.status >= 400) {
      throw new PlatformRequestError(`咪咕接口返回 ${response.status}`, response.status);
    }
    throw new PlatformRequestError("咪咕接口响应不是合法 JSON", response.status, {
      text: (response.body ?? "").slice(0, 200),
    });
  }
  if (response.status >= 400) {
    if (response.status === 401 || isLoginFailure(businessIssue(body))) {
      throw new MiguRecommendAuthError(body);
    }
    throw new PlatformRequestError(`咪咕接口返回 ${response.status}`, response.status, body);
  }
  const issue = businessIssue(body);
  if (issue.code !== "000000") {
    if (isLoginFailure(issue)) throw new MiguRecommendAuthError(body);
    const detail = issue.info ? `：${issue.info}` : "";
    throw new PlatformRequestError(
      `咪咕接口失败（${issue.code || "缺少业务码"}）${detail}`,
      response.status,
      body,
    );
  }
  const rotated = parseRotatedMiguPacmtoken(response.headers);
  if (rotated && rotated !== token) {
    // 正常情况下 useCookies 的原生 CookieJar 已替换持久凭据，先确认以避免写入重复域
    let persisted = "";
    try {
      persisted = await getMiguPacmtoken();
    } catch {
      persisted = "";
    }
    if (persisted !== rotated) await persistRotatedToken(rotated);
  }
  return { status: response.status, body };
};
