import type { OnlineFeatureResolution, OnlineProviderDescriptor } from "@shared/types/online";
import type { Platform } from "@shared/types/platform";
import {
  searchAlbums,
  searchArtists,
  searchPlaylists,
  searchSongs,
  type SearchResult,
} from "./index";
import { planOnlineFeature } from "@/platform/android/online/onlineRouting";
import type { OnlineRoutingContext } from "@/platform/android/online/routing/planner";

/** 可路由的搜索结果类别 */
export type SearchCategory = "songs" | "albums" | "artists" | "playlists";

/** 按功能解析后的搜索结果，携带真实来源用于导航与高亮 */
export interface RoutedSearchResult<T> extends SearchResult<T> {
  resolution: OnlineFeatureResolution;
}

/** 在线路由上下文，复用平台解析的可选条件 */
export type RoutedSearchContext = OnlineRoutingContext;

/**
 * 调用指定平台的原始搜索适配器
 * @param category - 搜索类别
 * @param platform - 实际请求的官方适配器平台
 * @param keyword - 搜索关键词
 * @param offset - 结果偏移
 * @param limit - 返回数量
 * @returns 原始搜索结果
 */
const searchCategory = <T>(
  category: SearchCategory,
  platform: Platform,
  keyword: string,
  offset: number,
  limit: number,
): Promise<SearchResult<T>> => {
  if (category === "songs") {
    return searchSongs(platform, keyword, offset, limit) as Promise<SearchResult<T>>;
  }
  if (category === "albums") {
    return searchAlbums(platform, keyword, offset, limit) as Promise<SearchResult<T>>;
  }
  if (category === "artists") {
    return searchArtists(platform, keyword, offset, limit) as Promise<SearchResult<T>>;
  }
  return searchPlaylists(platform, keyword, offset, limit) as Promise<SearchResult<T>>;
};

/**
 * 按偏好和实时提供方能力搜索，并在主平台失败时执行已启用的网易云兜底
 * @param category - 搜索类别
 * @param keyword - 搜索关键词
 * @param offset - 结果偏移
 * @param limit - 返回数量
 * @param context - 可选的显式平台条件
 * @returns 搜索结果及实际解析信息
 */
export const searchWithRouting = async <T>(
  category: SearchCategory,
  keyword: string,
  offset: number,
  limit: number,
  context: RoutedSearchContext = {},
): Promise<RoutedSearchResult<T>> => {
  const plan = planOnlineFeature("search", context);
  const primary = plan.attempts[0];
  if (!primary) throw new Error("当前没有可用的搜索提供方");
  try {
    const result = await searchCategory<T>(category, primary.platform, keyword, offset, limit);
    return { ...result, resolution: plan.resolution };
  } catch (primaryError) {
    const fallback = plan.attempts.find(
      (provider, index): provider is OnlineProviderDescriptor =>
        index > 0 && provider.kind === "official" && provider.platform === "netease",
    );
    if (!fallback) throw primaryError;
    try {
      const result = await searchCategory<T>(category, "netease", keyword, offset, limit);
      return {
        ...result,
        resolution: {
          feature: "search",
          access: "available",
          platform: "netease",
          providerId: fallback.id,
          fallback: true,
        },
      };
    } catch (fallbackError) {
      console.warn("[search] 网易云自动兜底失败", fallbackError);
      throw primaryError;
    }
  }
};
