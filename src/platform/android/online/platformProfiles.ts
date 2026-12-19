/**
 * Android 各平台的官方账号资料探测
 *
 * 只经应用自己的持久 cookie 罐请求官方接口，不读取网页脚本里的临时状态
 */

import type { PlatformProfile } from "@shared/types/platform";
import type { ApiPlatform } from "@shared/types/apis";
import { httpPlugin } from "../plugins/http";
import { qmRequest } from "./qqmusic/request";
import { kgGatewayRequest } from "./kugou/request";
import { encryptKugouPayload } from "./kugouRsa";

/** 网易云官方账号接口 */
const NETEASE_PROFILE_URL = "https://music.163.com/api/w/nuser/account/get";

/** 咪咕网页 SDK 使用的账号资料接口 */
const MIGU_PROFILE_URL = "https://c.musicapp.migu.cn/user/h5/user-info/v1.0";

/** 将未知输入收窄为普通对象 */
const asRecord = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === "object" ? (value as Record<string, unknown>) : {};

/** 安全读取非空字符串 */
const asText = (value: unknown): string =>
  typeof value === "string" || typeof value === "number" ? String(value) : "";

/** 把可能的协议头像统一为 HTTPS */
const secureUrl = (value: unknown): string => asText(value).replace(/^http:\/\//i, "https://");

/** 解析服务端返回的 JSON 文本或已解码对象 */
const decodeBody = (body: unknown): Record<string, unknown> => {
  if (typeof body !== "string") return asRecord(body);
  try {
    return asRecord(JSON.parse(body));
  } catch {
    return {};
  }
};

/** 酷我仅保存本地凭据时的非个人信息占位资料，不得伪造账号昵称、头像或会员状态 */
export const KUWO_LOCAL_PROFILE: Readonly<PlatformProfile> = {
  userId: "kuwo-local-credential",
  nickname: "凭据已保存（未验证）",
  avatarUrl: "",
  isVip: false,
};

/** 读取持久罐中当前平台的有效 cookie 名值 */
const readCookies = async (platform: ApiPlatform): Promise<Record<string, string>> => {
  if (!httpPlugin.getPlatformCookies) throw new Error("当前客户端不支持读取平台 cookie");
  const result = await httpPlugin.getPlatformCookies({ platform });
  const cookies: Record<string, string> = {};
  for (const item of String(result.cookie ?? "").split(";")) {
    const separator = item.indexOf("=");
    if (separator <= 0) continue;
    const name = item.slice(0, separator).trim();
    const value = item.slice(separator + 1).trim();
    if (name && value) cookies[name] = value;
  }
  return cookies;
};

/** 取首个非空 cookie */
const firstCookie = (cookies: Record<string, string>, names: string[]): string => {
  for (const name of names) {
    if (cookies[name]) return cookies[name];
  }
  return "";
};

/**
 * 查询网易云当前登录账号
 * @returns 已登录返回资料，服务端明确未登录返回 null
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
  const account = asRecord(data.account ?? payload.account ?? null);
  const profile = asRecord(data.profile ?? payload.profile ?? null);
  const userId = asText(profile.userId ?? account.id);
  if (account.anonimous === true || !userId) return null;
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
 * 查询 QQ 音乐当前登录账号
 * @returns 已登录返回资料，缺少或未被服务端认可返回 null
 */
const fetchQQMusicProfile = async (): Promise<PlatformProfile | null> => {
  const cookies = await readCookies("qqmusic");
  const uin = firstCookie(cookies, ["uin", "p_uin", "wxuin", "luin"]).replace(/^o/, "");
  const hasKey = Boolean(
    firstCookie(cookies, ["qm_keyst", "qqmusic_key", "qqmusic_key_hq", "p_skey", "skey", "pskey"]),
  );
  if (!uin || uin === "0" || !hasKey) return null;
  const info = await qmRequest<{
    info?: { nick?: string; nickname?: string; name?: string; logo?: string };
  }>("music.UserInfo.userInfoServer", "GetLoginUserInfo", {});
  const creator = asRecord(info.info);
  const nickname = asText(creator.nick ?? creator.nickname ?? creator.name);
  if (!nickname) return null;
  let vip: Record<string, unknown> = {};
  try {
    vip = asRecord(await qmRequest("VipLogin.VipLoginInter", "vip_login_base", {}));
  } catch (error) {
    console.warn("[qqmusic] 会员状态查询失败，保留基础资料", error);
  }
  const identity = asRecord(vip.identity);
  const flags = [
    vip.svip,
    identity.vip,
    identity.HugeVip,
    identity.huge_vip,
    identity.ExpVip,
    identity.exp_vip,
    identity.GroupVipFlag,
    identity.group_vip_flag,
    identity.CPLoverFlag,
    identity.cp_lover_flag,
  ];
  return {
    userId: uin,
    nickname,
    avatarUrl: secureUrl(creator.logo),
    isVip: flags.some((value) => Number(value) > 0),
    vipLevel: Number(identity.level ?? asRecord(vip.userinfo).music_level ?? 0),
  };
};

/**
 * 查询酷狗当前登录账号
 * @returns 已登录返回资料，缺少或未被服务端认可返回 null
 */
const fetchKugouProfile = async (): Promise<PlatformProfile | null> => {
  const cookies = await readCookies("kugou");
  const token = firstCookie(cookies, ["token", "t", "KuGouToken", "kugou_token"]);
  const userId = firstCookie(cookies, ["userid", "userId", "uid"]);
  if (!token || !userId) return null;
  const clientTime = Math.floor(Date.now() / 1000);
  const encrypted = encryptKugouPayload({ token, clienttime: clientTime });
  const payload = {
    visit_time: clientTime,
    usertype: 1,
    p: encrypted,
    userid: Number(userId),
  };
  const response = await kgGatewayRequest<{
    data?: {
      nickname?: string;
      pic?: string;
      vip_type?: number;
      userid?: number;
    };
  }>("/v3/get_my_info", {
    method: "POST",
    data: payload,
    headers: { "x-router": "usercenter.kugou.com" },
  });
  const data = asRecord(response.data);
  const nickname = asText(data.nickname);
  if (!nickname) return null;
  const vipType = Number(data.vip_type ?? 0);
  return {
    userId: asText(data.userid ?? userId),
    nickname,
    avatarUrl: secureUrl(data.pic),
    isVip: vipType > 0,
    vipLevel: vipType,
  };
};

/**
 * 经咪咕官方账号接口查询当前登录用户
 * @returns 已登录返回资料，服务端明确拒绝令牌时返回 null
 */
const fetchMiguProfile = async (): Promise<PlatformProfile | null> => {
  const cookies = await readCookies("migu");
  const token = firstCookie(cookies, ["pacmtoken"]);
  if (!token) return null;
  if (!httpPlugin.getPlatformCookies) throw new Error("当前客户端不支持读取平台 cookie");
  const response = await httpPlugin.request({
    url: MIGU_PROFILE_URL,
    method: "GET",
    headers: { pacmtoken: token },
  });
  if (response.status !== 200) throw new Error(`咪咕账号接口返回 ${response.status}`);
  const payload = decodeBody(response.body);
  if (asText(payload.code) !== "000000") return null;
  const data = asRecord(payload.data);
  const userId = asText(data.userId);
  if (!userId) return null;
  return {
    userId,
    nickname: asText(data.nickName ?? data.nickname),
    avatarUrl: secureUrl(data.smallIcon ?? data.avatar),
    isVip: Number(data.vipType ?? data.vipLevel ?? 0) > 0,
    vipLevel: Number(data.vipLevel ?? 0),
  };
};

/**
 * 从本地持久罐确认酷我凭据是否仍在
 * @returns 存在 userid 与 sid/websid 时返回占位资料，否则返回 null
 */
const fetchKuwoLocalProfile = async (): Promise<PlatformProfile | null> => {
  const cookies = await readCookies("kuwo");
  if (!cookies.userid || !firstCookie(cookies, ["sid", "websid"])) return null;
  return { ...KUWO_LOCAL_PROFILE };
};

/**
 * 获取平台官方账号资料
 * @param platform - 音源平台
 * @returns 已登录返回资料，明确未登录返回 null；网络或接口异常时抛出
 */
export const fetchPlatformProfile = async (
  platform: ApiPlatform,
): Promise<PlatformProfile | null> => {
  switch (platform) {
    case "netease":
      return fetchNeteaseProfile();
    case "qqmusic":
      return fetchQQMusicProfile();
    case "kugou":
      return fetchKugouProfile();
    case "kuwo":
      return fetchKuwoLocalProfile();
    case "migu":
      return fetchMiguProfile();
  }
};
