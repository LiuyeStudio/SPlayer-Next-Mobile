/**
 * 插件在线能力的纯校验与合并
 *
 * 同时运行在沙箱 worker 与渲染层主线程，不依赖任何宿主状态
 */

import type { OnlineFeature, PluginOnlineCapability } from "@shared/types/online";
import { ALL_PLATFORMS, isPlatform, type Platform } from "@shared/types/platform";

/** 全部在线功能，顺序即展示顺序 */
export const ONLINE_FEATURES: readonly OnlineFeature[] = [
  "search",
  "songUrl",
  "songDetail",
  "lyrics",
  "comments",
  "cover",
  "album",
  "artist",
  "playlist",
  "recommend",
  "user",
];

/** 单次声明最多扫描的条目数，防止超长数组占用 CPU */
export const MAX_ONLINE_CAPABILITY_ENTRIES = 64;

/** 单个平台最多扫描的功能项数量 */
export const MAX_ONLINE_CAPABILITY_FEATURES = 64;

/** 合法功能名的最大长度，超长字符串直接视为非法 */
const MAX_ONLINE_TOKEN_LENGTH = 32;

const FEATURE_SET: ReadonlySet<string> = new Set(ONLINE_FEATURES);

/**
 * 判断功能标识是否合法
 * @param value - 待校验的功能名
 * @returns 为合法 OnlineFeature 时返回 true
 */
export const isOnlineFeature = (value: unknown): value is OnlineFeature =>
  typeof value === "string" && value.length <= MAX_ONLINE_TOKEN_LENGTH && FEATURE_SET.has(value);

/**
 * 校验并规整在线能力声明：丢弃非法平台与功能项，按平台合并去重，无有效功能的平台不保留
 * @param input - 脚本或清单给出的原始声明
 * @returns 规整后的声明，平台按固定顺序排列
 */
export const normalizeOnlineCapabilities = (input: unknown): PluginOnlineCapability[] => {
  if (!Array.isArray(input)) return [];
  const merged = new Map<Platform, Set<OnlineFeature>>();
  for (const entry of input.slice(0, MAX_ONLINE_CAPABILITY_ENTRIES)) {
    if (entry === null || typeof entry !== "object") continue;
    const { platform, features } = entry as { platform?: unknown; features?: unknown };
    if (
      typeof platform !== "string" ||
      platform.length > MAX_ONLINE_TOKEN_LENGTH ||
      !isPlatform(platform) ||
      !Array.isArray(features)
    ) {
      continue;
    }
    let bucket = merged.get(platform);
    for (const feature of features.slice(0, MAX_ONLINE_CAPABILITY_FEATURES)) {
      if (!isOnlineFeature(feature)) continue;
      if (!bucket) {
        bucket = new Set<OnlineFeature>();
        merged.set(platform, bucket);
      }
      bucket.add(feature);
    }
  }
  const out: PluginOnlineCapability[] = [];
  for (const platform of ALL_PLATFORMS) {
    const features = merged.get(platform);
    if (features?.size) out.push({ platform, features: [...features] });
  }
  return out;
};

/**
 * 合并多份在线能力声明，同一平台取功能并集
 * @param groups - 待合并的声明列表，可含非法值
 * @returns 校验去重后的声明
 */
export const mergeOnlineCapabilities = (...groups: unknown[]): PluginOnlineCapability[] =>
  normalizeOnlineCapabilities(groups.flatMap((group) => normalizeOnlineCapabilities(group)));
