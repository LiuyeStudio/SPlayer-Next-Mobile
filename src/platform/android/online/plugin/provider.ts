/**
 * 插件驱动的非网易云在线平台
 *
 * 渲染层接口经显式白名单映射为 OnlineFeature，再由已启用、就绪且声明了该能力的
 * 插件通过 musicOnlineApi 返回官方结构响应。网络、登录态和音源凭据均由插件自行处理
 */

import { getDeclaredPluginOnlineProviders } from "../../plugin-host/onlineCapabilities";
import { getPluginRuntime } from "../../plugin-host/registry";
import { callOn } from "../../plugin-host/runtime";
import { PluginErrorCodes } from "@shared/defaults/plugin-api";
import { errorCodeOf } from "../../plugin-host/errors";
import { safeErrorSummary } from "../safeLog";
import { hasPlayableUrl, sanitizePluginPayload } from "./payload";
import { PLUGIN_PLATFORM_LABEL, type PluginPlatform, type PluginRoutableFeature } from "./types";
import type { PluginPlatformResponse } from "./types";

/** 平台实际暴露给渲染层的接口名到在线能力的显式白名单 */
export const PLUGIN_ONLINE_API_FEATURES = {
  qqmusic: {
    search: "search",
    song_url: "songUrl",
    songUrl: "songUrl",
    song_info: "songDetail",
    song_detail: "songDetail",
    songDetail: "songDetail",
    lyric: "lyrics",
    lyrics: "lyrics",
    comment: "comments",
    album: "album",
    artist: "artist",
    song_list: "playlist",
    songList: "playlist",
    playlist: "playlist",
    cover: "cover",
  },
  kugou: {
    search: "search",
    song_url: "songUrl",
    song_url_v1: "songUrl",
    songUrl: "songUrl",
    song_info: "songDetail",
    song_detail: "songDetail",
    songDetail: "songDetail",
    lyric: "lyrics",
    lyrics: "lyrics",
    comment: "comments",
    album: "album",
    album_detail: "album",
    artist: "artist",
    artist_detail: "artist",
    playlist: "playlist",
    playlist_detail: "playlist",
  },
  kuwo: {
    search: "search",
    search_album: "album",
    search_artist: "artist",
    search_playlist: "playlist",
    song_url: "songUrl",
    songUrl: "songUrl",
    song_detail: "songDetail",
    songDetail: "songDetail",
    song_details: "songDetail",
    songDetails: "songDetail",
    lyric: "lyrics",
    lyrics: "lyrics",
    comment: "comments",
    comments: "comments",
    comment_hot: "comments",
    cover: "cover",
    album: "album",
    album_info: "album",
    artist: "artist",
    artist_info: "artist",
    artist_list: "artist",
    artist_songs: "artist",
    artist_albums: "artist",
    playlist: "playlist",
    playlist_info: "playlist",
    playlist_by_tag: "playlist",
    playlist_home: "playlist",
    playlist_new: "playlist",
    playlist_tags: "playlist",
  },
  migu: {
    search: "search",
    song_url: "songUrl",
    songUrl: "songUrl",
    song_info: "songDetail",
    song_detail: "songDetail",
    songDetail: "songDetail",
    lyric: "lyrics",
    lyrics: "lyrics",
    comment: "comments",
    comments: "comments",
    cover: "cover",
    album: "album",
    album_detail: "album",
    album_songs: "album",
    artist: "artist",
    artist_detail: "artist",
    singer: "artist",
    singer_detail: "artist",
    artist_songs: "artist",
    singer_songs: "artist",
    artist_albums: "artist",
    singer_albums: "artist",
    playlist: "playlist",
    playlist_detail: "playlist",
    playlist_songs: "playlist",
  },
} as const satisfies Record<PluginPlatform, Readonly<Record<string, PluginRoutableFeature>>>;

/**
 * 查找渲染层接口对应的插件在线能力
 * @param platform - 非网易云在线平台
 * @param name - 渲染层实际调用的接口名
 * @returns 白名单内的在线能力，未约定或属于推荐、账号子场景的接口返回 undefined
 */
export const pluginApiFeatureFor = (
  platform: PluginPlatform,
  name: string,
): PluginRoutableFeature | undefined => {
  const methods: Readonly<Record<string, PluginRoutableFeature>> =
    PLUGIN_ONLINE_API_FEATURES[platform];
  return Object.prototype.hasOwnProperty.call(methods, name) ? methods[name] : undefined;
};

/**
 * 生成可识别的失败响应
 * @param message - 说明为何无法完成
 * @param status - 失败状态码
 * @param code - 响应体中的业务码
 * @returns 固定结构的失败响应
 */
const failure = (message: string, status = 404, code: number = status): PluginPlatformResponse => ({
  status,
  body: { code, message },
});

/**
 * 校验插件返回值并保持统一响应结构
 * @param result - musicOnlineApi 处理器返回值
 * @param pluginId - 返回结果的插件标识
 * @param label - 平台展示名
 * @returns 合法的状态码与响应体，非法结果归一为插件上游错误
 */
const normalizeEnvelope = (
  result: unknown,
  pluginId: string,
  label: string,
): PluginPlatformResponse => {
  if (!result || typeof result !== "object") {
    return failure(`${label} 插件 ${pluginId} 返回了无效的接口响应`, 502);
  }
  if ("ok" in result && typeof result.ok === "boolean") {
    const { ok, status, body, data, error } = result as {
      ok: boolean;
      status?: unknown;
      body?: unknown;
      data?: unknown;
      error?: unknown;
    };
    const validStatus = Number.isInteger(status) && Number(status) >= 100 && Number(status) <= 599;
    const responseStatus = validStatus ? Number(status) : ok ? 200 : 502;
    if (!ok) {
      if ("body" in result) return { status: responseStatus, body };
      const detail =
        typeof error === "string"
          ? error
          : error && typeof error === "object" && "message" in error
            ? safeErrorSummary(error.message)
            : "未提供错误说明";
      return failure(`${label} 插件 ${pluginId} 调用失败：${detail}`, responseStatus);
    }
    if ("body" in result && body !== undefined) return { status: responseStatus, body };
    if ("data" in result && data !== undefined) return { status: responseStatus, body: data };
    return failure(`${label} 插件 ${pluginId} 的接口响应缺少主体`, 502);
  }
  if ("status" in result && "body" in result) {
    const { status, body } = result as { status: unknown; body: unknown };
    if (Number.isInteger(status) && Number(status) >= 100 && Number(status) <= 599) {
      return { status: Number(status), body };
    }
  }
  return failure(`${label} 插件 ${pluginId} 返回了无效的接口响应`, 502);
};

/**
 * 清洗插件响应里的地址，并拒绝没有安全播放地址的取址结果
 * @param response - 已归一化的插件响应
 * @param pluginId - 返回结果的插件标识
 * @param label - 平台展示名
 * @param feature - 当前在线能力
 * @returns 可安全下发的响应
 */
const normalizeResponse = (
  response: PluginPlatformResponse,
  pluginId: string,
  label: string,
  feature: PluginRoutableFeature,
): PluginPlatformResponse => {
  const body = sanitizePluginPayload(response.body, feature);
  if (body === undefined) {
    return failure(`${label} 插件 ${pluginId} 返回了无效的接口响应`, 502);
  }
  if (response.status >= 400) return { ...response, body };
  if (feature === "songUrl" && !hasPlayableUrl(body)) {
    return failure(`${label} 插件 ${pluginId} 未返回安全的 HTTPS 播放地址`, 502);
  }
  return { ...response, body };
};

/**
 * 从实时声明里挑选可调用的插件并派发通用在线接口
 * @param platform - 非网易云在线平台
 * @param name - 渲染层接口名
 * @param params - 接口参数
 * @returns 插件官方结构响应，或归一后的无提供方、超时与执行错误
 */
export const callPluginPlatform = async (
  platform: PluginPlatform,
  name: string,
  params: Record<string, unknown> = {},
): Promise<PluginPlatformResponse> => {
  const label = PLUGIN_PLATFORM_LABEL[platform];
  const feature = pluginApiFeatureFor(platform, name);
  if (!feature) return failure(`${label} 的 ${name} 接口未开放给插件通道`);

  let lastFailure: PluginPlatformResponse | null = null;
  for (const provider of getDeclaredPluginOnlineProviders()) {
    if (
      provider.kind !== "plugin" ||
      provider.platform !== platform ||
      !provider.features.includes(feature)
    ) {
      continue;
    }
    const prefix = "plugin:";
    const suffix = `:${platform}`;
    if (!provider.id.startsWith(prefix) || !provider.id.endsWith(suffix)) continue;
    const pluginId = provider.id.slice(prefix.length, -suffix.length);
    if (!pluginId) continue;
    const runtime = getPluginRuntime(pluginId);
    // 声明快照之后插件可能已禁用或重载，实际派发前必须再次确认运行时状态
    if (!runtime?.enabled || runtime.status.state !== "ready") continue;
    if (
      !runtime.status.onlineCapabilities?.some(
        (capability) => capability.platform === platform && capability.features.includes(feature),
      )
    ) {
      continue;
    }
    try {
      const result = await callOn(runtime, "musicOnlineApi", { platform, name, params });
      lastFailure = normalizeResponse(
        normalizeEnvelope(result, pluginId, label),
        pluginId,
        label,
        feature,
      );
      if (lastFailure.status < 400) return lastFailure;
    } catch (error) {
      lastFailure = failure(
        `${label} 插件 ${pluginId} 调用 ${name} 失败：${safeErrorSummary(error)}`,
        errorCodeOf(error) === PluginErrorCodes.REQUEST_TIMEOUT ? 504 : 502,
      );
    }
  }
  return lastFailure ?? failure(`${label} 的 ${name} 需要已启用且声明了 ${feature} 能力的插件`);
};
