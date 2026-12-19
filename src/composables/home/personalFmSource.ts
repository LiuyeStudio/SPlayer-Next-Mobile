import type { Track } from "@shared/types/player";
import type { PersonalFmOptions } from "@shared/types/platform/netease";
import type { Platform } from "@shared/types/platform";
import { fetchPersonalFm } from "@/apis/recommend/netease";
import { getOnlineSurfaceAvailability } from "@/platform/android/online/availability";
import { getOnlineRoutingPreferences } from "@/platform/online/preferences";
import { useUserStore } from "@/stores/user";

/** 当前仅网易云内置提供私人 FM */
export type PersonalFmProvider = "netease";

/**
 * 解析平台是否具备当前可用的私人 FM 提供方
 * @param platform - 实际承接能力的底层平台
 * @returns 可用的提供方，其余平台为 null
 */
export const resolvePersonalFmProvider = (
  platform: Platform | null | undefined,
): PersonalFmProvider | null => (platform === "netease" ? "netease" : null);

/**
 * 按当前路由偏好与网易云真实登录态解析私人 FM 提供方
 * @returns 当前可用的提供方，需要登录或路由未承接时为 null
 */
export const resolveActivePersonalFmProvider = (): PersonalFmProvider | null => {
  const user = useUserStore();
  const surface = getOnlineSurfaceAvailability("personalFm", {
    preferences: getOnlineRoutingPreferences(),
    neteaseAuthenticated: user.isLoggedIn,
  });
  if (surface.state !== "available") return null;
  return resolvePersonalFmProvider(surface.providerPlatform);
};

/**
 * 拉取一批私人 FM 曲目
 * @param provider - 已确认可用的提供方
 * @param options - 可选的 FM 模式与场景选项
 * @returns 网易云曲目列表，提供方不可用时静默返回空数组
 */
export const fetchPersonalFmTracks = async (
  provider: PersonalFmProvider | null,
  options?: PersonalFmOptions,
): Promise<Track[]> => {
  if (provider === "netease") return fetchPersonalFm(options);
  return [];
};
