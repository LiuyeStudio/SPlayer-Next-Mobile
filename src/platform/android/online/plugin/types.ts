/**
 * 插件驱动平台的公共类型
 *
 * 四家非网易云平台的在线接口统一由插件通过 musicOnlineApi 承接
 */

import type { OnlineFeature } from "@shared/types/online";

/** 走插件实现的在线平台 */
export type PluginPlatform = "qqmusic" | "kugou" | "kuwo" | "migu";

/** 能由显式接口名确认的插件在线能力；推荐与账号还包含未约定的场景，不按粗粒度能力放行 */
export const PLUGIN_ROUTABLE_FEATURES = [
  "search",
  "songUrl",
  "songDetail",
  "lyrics",
  "comments",
  "cover",
  "album",
  "artist",
  "playlist",
] as const satisfies readonly OnlineFeature[];

/** 插件可路由的在线能力 */
export type PluginRoutableFeature = (typeof PLUGIN_ROUTABLE_FEATURES)[number];

/** 平台展示名，用于拼装失败提示 */
export const PLUGIN_PLATFORM_LABEL: Record<PluginPlatform, string> = {
  qqmusic: "QQ 音乐",
  kugou: "酷狗音乐",
  kuwo: "酷我音乐",
  migu: "咪咕音乐",
};

/**
 * 平台在插件侧的音源键，按优先级排列
 *
 * 通用插件习惯用 qq / kugou，LX 音源脚本沿用 tx / kg
 */
export const PLUGIN_SOURCE_KEYS: Record<PluginPlatform, readonly string[]> = {
  qqmusic: ["qq", "tx"],
  kugou: ["kugou", "kg"],
  kuwo: ["kuwo", "kw"],
  migu: ["migu", "mg"],
};

/** 插件音源搜索返回的单个候选，extra 为插件自定义字段 */
export interface PluginSearchCandidate {
  id: string;
  name: string;
  singer?: string;
  album?: string;
  durationMs?: number;
  cover?: string;
  extra?: Record<string, unknown>;
}

/** 单个接口的响应，成功与失败都只带状态码与响应体 */
export interface PluginPlatformResponse {
  status: number;
  body: unknown;
}
