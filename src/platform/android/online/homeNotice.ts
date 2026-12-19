import type { Platform } from "@shared/types/platform";
import type { OnlineSurfaceAvailability } from "./availability";

/** 首页对当前平台在线能力的提示类型 */
export type HomeOnlineNotice = "fallback" | "loginRequired" | "unavailable" | null;

/**
 * 根据当前平台真实支持的入口选择首页提示
 * @param selectedPlatform - 用户选择的在线平台
 * @param surfaces - 首页全部在线入口的可用性
 * @returns 网易云无需提示；其他平台仅在自身支持且需登录时提示登录，兜底所需的登录按不可用处理
 */
export const getHomeOnlineNotice = (
  selectedPlatform: Platform,
  surfaces: readonly OnlineSurfaceAvailability[],
): HomeOnlineNotice => {
  if (selectedPlatform === "netease") return null;
  if (
    surfaces.some(
      (surface) =>
        surface.surface === "homeDiscover" && surface.state === "available" && surface.fallback,
    )
  ) {
    return "fallback";
  }
  if (surfaces.some((surface) => surface.state === "loginRequired" && !surface.fallback)) {
    return "loginRequired";
  }
  return "unavailable";
};
