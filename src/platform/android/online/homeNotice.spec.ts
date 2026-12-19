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
  it("所选平台均可正常进入首页，不再返回任何能力提示", () => {
    for (const platform of ["netease", "qqmusic", "kugou", "kuwo", "migu"] as const) {
      for (const neteaseAuthenticated of [false, true]) {
        expect(
          getHomeOnlineNotice(platform, resolveSurfaces(platform, neteaseAuthenticated)),
        ).toBeNull();
      }
    }
  });

  it("即使旧调用方传入登录或不可用状态也保持静默", () => {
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

    expect(getHomeOnlineNotice("qqmusic", [nativeLogin])).toBeNull();
  });
});
