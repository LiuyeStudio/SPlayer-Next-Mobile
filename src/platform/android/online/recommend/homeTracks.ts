/**
 * 首页推荐曲目的真实提供方
 *
 * 酷狗每日推荐复用已归一化的每日歌曲接口；其他平台没有可确认的推荐后端，
 * 由首页继续展示网易云公开推荐或本地内容，不伪造接入
 */

import type { Platform } from "@shared/types/platform";
import type { Track } from "@shared/types/player";
import { kgSongsToTracks } from "@/utils/format/kugou";
import { fetchKugouEverydayRecommend } from "../kugou/endpoints/recommend";
import { readKugouPersonalSession } from "../kugou/recommend/session";
import { safeErrorSummary } from "../safeLog";

/** 首页每日推荐可用的真实提供方 */
export type HomeDailyProvider = "kugou";

/**
 * 解析平台是否具备可展示的每日推荐提供方
 * @param platform - 用户当前选择的平台
 * @returns 可用的提供方，无后端时为 null
 */
export const resolveHomeDailyProvider = (
  platform: Platform | null | undefined,
): HomeDailyProvider | null => (platform === "kugou" ? "kugou" : null);

/**
 * 拉取酷狗每日推荐并转换为可播放曲目
 * @returns 曲目列表，未登录、接口失败或响应无法识别时静默返回空数组
 */
export const fetchKugouDailyTracks = async (): Promise<Track[]> => {
  try {
    const session = await readKugouPersonalSession();
    if (!session) return [];
    const feed = await fetchKugouEverydayRecommend(session);
    return kgSongsToTracks(feed.songs);
  } catch (error) {
    console.warn("[home] 酷狗每日推荐不可用，已静默回退:", safeErrorSummary(error));
    return [];
  }
};
