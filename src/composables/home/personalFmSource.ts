import type { Track } from "@shared/types/player";
import type { PersonalFmOptions } from "@shared/types/platform/netease";
import type { Platform } from "@shared/types/platform";
import type { KGSong } from "@shared/types/platform/kugou";
import { ALL_PLATFORMS } from "@shared/types/platform";
import { fetchPersonalFm } from "@/apis/recommend/netease";
import { getOnlineSurfaceAvailability } from "@/platform/android/online/availability";
import { getOnlineRoutingPreferences } from "@/platform/online/preferences";
import { callKugou } from "@/platform/android/online/kugou/api";
import { callMigu } from "@/platform/android/online/migu/api";
import { kgSongsToTracks } from "@/utils/format/kugou";
import { useDataStore } from "@/stores/data";
import { useUserStore } from "@/stores/user";

/** 已接入私人 FM 真实取曲能力的平台 */
export type PersonalFmProvider = "netease" | "kugou" | "migu";

/**
 * 解析平台是否具备可用的私人 FM 提供方
 * @param platform - 实际承接能力的底层平台
 * @returns 可用的提供方，缺少后端时为 null
 */
export const resolvePersonalFmProvider = (
  platform: Platform | null | undefined,
): PersonalFmProvider | null =>
  platform === "netease" || platform === "kugou" || platform === "migu" ? platform : null;

/**
 * 按当前路由偏好与各平台真实登录态解析可用的私人 FM 提供方
 * @returns 当前可用的提供方，需要登录或路由未承接时为 null
 */
export const resolveActivePersonalFmProvider = (): PersonalFmProvider | null => {
  const data = useDataStore();
  const user = useUserStore();
  const authenticatedPlatforms: Partial<Record<Platform, boolean>> = Object.fromEntries(
    ALL_PLATFORMS.map((platform) => [platform, data.platformProfiles[platform] != null]),
  );
  const surface = getOnlineSurfaceAvailability("personalFm", {
    preferences: getOnlineRoutingPreferences(),
    neteaseAuthenticated: user.isLoggedIn,
    authenticatedPlatforms,
  });
  if (surface.state !== "available") return null;
  return resolvePersonalFmProvider(surface.providerPlatform);
};

/**
 * 拉取一批私人 FM 曲目
 * @param provider - 已确认可用的提供方
 * @param options - 可选的 FM 模式与场景选项，仅网易云后端支持
 * @returns 统一曲目列表，提供方不可用时静默返回空数组
 */
export const fetchPersonalFmTracks = async (
  provider: PersonalFmProvider | null,
  options?: PersonalFmOptions,
): Promise<Track[]> => {
  if (provider === "netease") return fetchPersonalFm(options);
  if (provider === "kugou") {
    const response = await callKugou("recommend", { scene: "personalFm" });
    if (response.status !== 200) {
      throw new Error(`酷狗私人 FM 返回异常状态：${response.status}`);
    }
    return kgSongsToTracks(
      Array.isArray(response.body.songs) ? (response.body.songs as KGSong[]) : [],
    );
  }
  if (provider === "migu") {
    const response = await callMigu("recommend", { scene: "personalFm" });
    if (response.status !== 200) {
      throw new Error(`咪咕私人 FM 返回异常状态：${response.status}`);
    }
    return Array.isArray(response.body.tracks) ? (response.body.tracks as Track[]) : [];
  }
  return [];
};
