/**
 * 首页推荐与私人 FM 的真实提供方解析
 *
 * 目前只有网易云具备可确认的私人 FM 后端；缺少后端的平台静默返回空结果，
 * 由界面省略或禁用入口，不展示未接入提示
 */

import type { Track } from "@shared/types/player";
import type { Platform } from "@shared/types/platform";
import type { PersonalFmOptions } from "@shared/types/platform/netease";
import { fetchPersonalFm } from "@/apis/recommend/netease";
import { getOnlineRoutingPreferences } from "@/platform/online/preferences";
import { useUserStore } from "@/stores/user";
import { getOnlineSurfaceAvailability } from "../availability";

/** 已确认可用的私人 FM 提供方 */
export type PersonalFmProvider = "netease";

/**
 * 解析平台是否具备可用的私人 FM 提供方
 * @param platform - 实际承接能力的底层平台
 * @returns 可用的提供方，缺少后端时为 null
 */
export const resolvePersonalFmProvider = (
  platform: Platform | null | undefined,
): PersonalFmProvider | null => (platform === "netease" ? "netease" : null);

/**
 * 拉取一批私人 FM 曲目
 * @param provider - 已确认可用的提供方
 * @param options - 可选的 FM 模式与场景选项
 * @returns 曲目列表，提供方不可用时静默返回空数组
 */
export const fetchPersonalFmTracks = async (
  provider: PersonalFmProvider | null,
  options?: PersonalFmOptions,
): Promise<Track[]> => {
  if (provider !== "netease") return [];
  return fetchPersonalFm(options);
};

/**
 * 按当前路由偏好与实际登录态解析可用的私人 FM 提供方
 * @returns 当前可用的提供方，需要登录或路由未兜底时为 null
 */
export const resolveActivePersonalFmProvider = (): PersonalFmProvider | null => {
  const surface = getOnlineSurfaceAvailability("personalFm", {
    preferences: getOnlineRoutingPreferences(),
    neteaseAuthenticated: useUserStore().isLoggedIn,
  });
  if (surface.state !== "available") return null;
  return resolvePersonalFmProvider(surface.providerPlatform);
};
