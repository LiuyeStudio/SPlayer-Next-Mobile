/**
 * Android 网易云账号的官方资料探测
 *
 * 只经应用自己的持久 cookie 罐请求官方接口，不读取网页脚本里的临时状态
 */

import type { PlatformProfile } from "@shared/types/platform";
import type { ApiPlatform } from "@shared/types/apis";
import { isExplicitNeteaseAuthFailure } from "@/apis/neteaseAuth";
import { httpPlugin } from "../plugins/http";

/** 网易云官方账号接口 */
const NETEASE_PROFILE_URL = "https://music.163.com/api/w/nuser/account/get";

/** 将未知输入收窄为普通对象 */
const asRecord = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === "object" ? (value as Record<string, unknown>) : {};

/** 安全读取非空字符串 */
const asText = (value: unknown): string =>
  typeof value === "string" || typeof value === "number" ? String(value) : "";

/** 把可能的协议头像统一为 HTTPS */
const secureUrl = (value: unknown): string => asText(value).replace(/^http:\/\//i, "https://");

/**
 * 解析服务端返回的 JSON 文本或已解码对象
 * @param body - 原生 HTTP 插件返回的响应体
 * @returns JSON 对象，空体、非对象或非法 JSON 时抛出
 */
const decodeBody = (body: unknown): Record<string, unknown> => {
  let parsed: unknown = body;
  if (typeof body === "string") {
    try {
      parsed = JSON.parse(body);
    } catch {
      throw new Error("网易云账号接口响应不是有效 JSON");
    }
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("网易云账号接口响应格式异常");
  }
  return parsed as Record<string, unknown>;
};

/**
 * 查询网易云当前登录账号
 * @returns 已登录返回资料，服务端明确未登录返回 null；其它业务码或异常响应时抛出
 */
const fetchNeteaseProfile = async (): Promise<PlatformProfile | null> => {
  const response = await httpPlugin.request({
    url: NETEASE_PROFILE_URL,
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: "",
  });
  if (response.status !== 200) throw new Error(`网易云账号接口返回 ${response.status}`);
  const payload = decodeBody(response.body);
  const data = asRecord(payload.data);
  // 官方接口直接返回账号字段，部分代理会在外层再包一层 data
  const wrapped = "code" in data || "account" in data || "profile" in data ? data : payload;
  const rawCode = wrapped.code ?? payload.code;
  const code =
    rawCode === undefined || rawCode === null || rawCode === "" ? undefined : Number(rawCode);
  if (code !== undefined && !Number.isFinite(code)) {
    throw new Error(`网易云账号接口业务码异常：${String(rawCode)}`);
  }
  // 仅明确的未登录或凭据失效视为匿名，其它非 200 业务码按接口异常处理，避免清空离线资料
  if (
    isExplicitNeteaseAuthFailure({
      body: {
        code,
        msg: wrapped.msg ?? payload.msg,
        message: wrapped.message ?? payload.message,
      },
    })
  ) {
    return null;
  }
  if (code !== undefined && code !== 200) {
    throw new Error(`网易云账号接口业务异常：${code}`);
  }
  const account = asRecord(wrapped.account ?? payload.account);
  const profile = asRecord(wrapped.profile ?? payload.profile);
  const userId = asText(profile.userId ?? account.id);
  if (account.anonimous === true) return null;
  if (!userId) {
    const hasAccountFields =
      "account" in wrapped || "profile" in wrapped || "account" in payload || "profile" in payload;
    if (hasAccountFields) return null;
    throw new Error("网易云账号接口响应缺少账号资料");
  }
  const vipType = Number(profile.vipType ?? account.vipType ?? 0);
  return {
    userId,
    nickname: asText(profile.nickname ?? account.userName),
    avatarUrl: secureUrl(profile.avatarUrl),
    isVip: vipType > 0,
    vipLevel: vipType,
  };
};

/**
 * 获取平台官方账号资料
 * @param platform - 音源平台
 * @returns 已登录返回资料，明确未登录返回 null；网络或接口异常时抛出
 */
export const fetchPlatformProfile = async (
  platform: ApiPlatform,
): Promise<PlatformProfile | null> => {
  if (platform !== "netease") return null;
  return fetchNeteaseProfile();
};
