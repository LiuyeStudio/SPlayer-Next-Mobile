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

describe("在线入口可用性", () => {
  it("四家非网易云入口不可用，网易云入口仍只反映官方能力与真实登录态", () => {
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
          if (platform !== "netease") {
            expect(result).toEqual({
              surface,
              selectedPlatform: platform,
              feature: featureOf(surface),
              state: "unavailable",
              fallback: false,
            });
            continue;
          }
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

  it("插件声明 recommend 或 user 也不会开放入口，非网易云永不借网易云账号承接", () => {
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
      if (platform === "netease") {
        expect(result).toMatchObject({
          providerPlatform: "netease",
          providerId: "official:netease",
        });
      } else {
        expect(result).toMatchObject({ state: "unavailable" });
        expect(result.providerPlatform).toBeUndefined();
      }
      expect(result.fallback).toBe(false);
    }
  });
});
