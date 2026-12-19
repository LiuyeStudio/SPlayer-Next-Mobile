import { describe, expect, it } from "vitest";
import type { OnlineFeature } from "@shared/types/online";
import type { Platform } from "@shared/types/platform";
import { OFFICIAL_RECOMMEND_ACCESS, OFFICIAL_USER_ACCESS } from "./routing/capabilities";
import type { OnlineSurface } from "./availability";
import { getOnlineSurfaceAvailability } from "./availability";

const platforms: Platform[] = ["netease", "qqmusic", "kugou", "kuwo", "migu"];
const personalized: OnlineSurface[] = [
  "personalFm",
  "dailyRecommend",
  "heartMode",
  "likedSongs",
  "favorites",
];
const surfaces: OnlineSurface[] = [...personalized, "homeDiscover"];
const featureOf = (surface: OnlineSurface): OnlineFeature =>
  surface === "likedSongs" || surface === "favorites" ? "user" : "recommend";
const accessOf = (surface: OnlineSurface, platform: Platform) => {
  if (surface === "likedSongs") return OFFICIAL_USER_ACCESS[platform].likedSongs;
  if (surface === "favorites") return OFFICIAL_USER_ACCESS[platform].favorites;
  const scene =
    surface === "homeDiscover"
      ? "home"
      : surface === "dailyRecommend"
        ? "daily"
        : surface === "heartMode"
          ? "heart"
          : surface;
  return OFFICIAL_RECOMMEND_ACCESS[platform][scene];
};

describe("官方在线入口可用性", () => {
  it("所有平台的每个入口只反映所选平台的官方能力与真实登录态", () => {
    for (const platform of platforms) {
      for (const surface of surfaces) {
        const access = accessOf(surface, platform);
        for (const authenticated of [false, true]) {
          const result = getOnlineSurfaceAvailability(surface, {
            preferences: { preferredPlatform: platform, fallbackToNetease: true },
            neteaseAuthenticated: authenticated,
            authenticatedPlatforms: { [platform]: authenticated },
          });
          expect(result.surface).toBe(surface);
          expect(result.selectedPlatform).toBe(platform);
          expect(result.fallback).toBe(false);
          if (!access) {
            expect(result).toEqual({
              surface,
              selectedPlatform: platform,
              feature: featureOf(surface),
              state: "unavailable",
              fallback: false,
            });
            continue;
          }
          const needsAuthentication = !authenticated && access === "authenticated";
          expect(result).toMatchObject({
            state: needsAuthentication ? "loginRequired" : "available",
            providerPlatform: platform,
            providerId: `official:${platform}`,
          });
          if (needsAuthentication) {
            expect(result.loginPlatform).toBe(platform);
          } else {
            expect(result.loginPlatform).toBeUndefined();
          }
        }
      }
    }
  });

  it("选择其他平台时永远不会由网易云账号或插件承接", () => {
    const claimed = [
      {
        id: "plugin:claim-recommend:migu",
        kind: "plugin" as const,
        platform: "migu" as const,
        features: ["recommend", "user"] as const,
      },
    ];
    for (const platform of platforms) {
      const result = getOnlineSurfaceAvailability("personalFm", {
        preferences: { preferredPlatform: platform, fallbackToNetease: true },
        providers: claimed,
        neteaseAuthenticated: true,
        authenticatedPlatforms: { [platform]: false },
      });
      expect(result.providerPlatform ?? platform).toBe(platform);
      if (platform !== "netease") {
        expect(result.providerPlatform).not.toBe("netease");
      }
      expect(result.fallback).toBe(false);
    }
  });
});
