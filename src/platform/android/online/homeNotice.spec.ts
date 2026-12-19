import { describe, expect, it } from "vitest";
import type { Platform } from "@shared/types/platform";
import type { OnlineSurface, OnlineSurfaceAvailability } from "./availability";
import { getOnlineSurfaceAvailability } from "./availability";
import { getHomeOnlineNotice } from "./homeNotice";

const surfaces: OnlineSurface[] = [
  "personalFm",
  "dailyRecommend",
  "heartMode",
  "likedSongs",
  "favorites",
  "homeDiscover",
];

/** 按真实规划器生成某平台的全部首页入口状态 */
const resolveSurfaces = (
  platform: Platform,
  neteaseAuthenticated: boolean,
): OnlineSurfaceAvailability[] =>
  surfaces.map((surface) =>
    getOnlineSurfaceAvailability(surface, {
      preferences: { preferredPlatform: platform, fallbackToNetease: true },
      providers: [],
      neteaseAuthenticated,
    }),
  );

describe("首页在线能力提示", () => {
  it("网易云保持原首页不展示平台提示", () => {
    expect(getHomeOnlineNotice("netease", resolveSurfaces("netease", false))).toBeNull();
  });

  it("所选平台未接入推荐时，不把网易云兜底所需登录显示成平台登录提示", () => {
    const notice = getHomeOnlineNotice("qqmusic", resolveSurfaces("qqmusic", false));

    expect(notice).toBe("unavailable");
  });

  it("网易云已登录并真实承接兜底后展示兜底说明", () => {
    expect(getHomeOnlineNotice("migu", resolveSurfaces("migu", true))).toBe("fallback");
  });

  it("只有当前平台自身支持的入口确实需要登录时才展示登录提示", () => {
    const nativeLogin: OnlineSurfaceAvailability = {
      surface: "homeDiscover",
      state: "loginRequired",
      selectedPlatform: "qqmusic",
      feature: "recommend",
      providerPlatform: "qqmusic",
      providerId: "plugin:qq-recommend",
      fallback: false,
      loginPlatform: "qqmusic",
    };

    expect(getHomeOnlineNotice("qqmusic", [nativeLogin])).toBe("loginRequired");
  });
});
