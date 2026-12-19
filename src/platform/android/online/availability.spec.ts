import { describe, expect, it } from "vitest";
import type { Platform } from "@shared/types/platform";
import type { OnlineSurface } from "./availability";
import { getOnlineSurfaceAvailability } from "./availability";

const preferencesOf = (preferredPlatform: Platform, fallbackToNetease: boolean) => ({
  preferredPlatform,
  fallbackToNetease,
});

const personalized: OnlineSurface[] = [
  "personalFm",
  "dailyRecommend",
  "heartMode",
  "likedSongs",
  "favorites",
];

describe("首页与账号内容页在线入口解析", () => {
  it("网易云已登录时全部入口使用网易云官方能力", () => {
    for (const surface of [...personalized, "homeDiscover" as const]) {
      expect(
        getOnlineSurfaceAvailability(surface, {
          preferences: preferencesOf("netease", true),
          providers: [],
          neteaseAuthenticated: true,
        }),
      ).toMatchObject({
        surface,
        state: "available",
        selectedPlatform: "netease",
        providerPlatform: "netease",
        providerId: "official:netease",
        fallback: false,
      });
    }
  });

  it("网易云未登录时保留游客公共推荐，个性化入口要求登录", () => {
    for (const surface of personalized) {
      expect(
        getOnlineSurfaceAvailability(surface, {
          preferences: preferencesOf("netease", true),
          providers: [],
          neteaseAuthenticated: false,
        }),
      ).toMatchObject({
        state: "loginRequired",
        providerPlatform: "netease",
        fallback: false,
        loginPlatform: "netease",
      });
    }
    expect(
      getOnlineSurfaceAvailability("homeDiscover", {
        preferences: preferencesOf("netease", true),
        providers: [],
        neteaseAuthenticated: false,
      }),
    ).toMatchObject({ state: "available", providerPlatform: "netease", fallback: false });
  });

  it("选择咪咕并开启兜底、网易云已登录时由网易云承接个性化入口并标记回退", () => {
    for (const surface of personalized) {
      expect(
        getOnlineSurfaceAvailability(surface, {
          preferences: preferencesOf("migu", true),
          providers: [],
          neteaseAuthenticated: true,
        }),
      ).toMatchObject({
        surface,
        state: "available",
        selectedPlatform: "migu",
        providerPlatform: "netease",
        providerId: "official:netease",
        fallback: true,
      });
    }
  });

  it("选择咪咕并开启兜底但网易云未登录时诚实要求登录，不把咪咕账号当成网易云账号", () => {
    for (const surface of personalized) {
      expect(
        getOnlineSurfaceAvailability(surface, {
          preferences: preferencesOf("migu", true),
          providers: [],
          neteaseAuthenticated: false,
        }),
      ).toMatchObject({
        state: "loginRequired",
        providerPlatform: "netease",
        loginPlatform: "netease",
        fallback: true,
      });
    }
  });

  it("关闭兜底后非网易平台没有个性化提供方，入口明确不可用", () => {
    for (const platform of ["qqmusic", "kugou", "kuwo", "migu"] as const) {
      for (const surface of personalized) {
        expect(
          getOnlineSurfaceAvailability(surface, {
            preferences: preferencesOf(platform, false),
            providers: [],
            neteaseAuthenticated: true,
          }),
        ).toMatchObject({
          state: "unavailable",
          selectedPlatform: platform,
          fallback: false,
        });
      }
    }
  });

  it("插件声明不能把宿主未实现的个性化入口变成可用", () => {
    const claimed = [
      {
        id: "plugin:claim-recommend:migu",
        kind: "plugin" as const,
        platform: "migu" as const,
        features: ["recommend", "user"] as const,
      },
    ];
    expect(
      getOnlineSurfaceAvailability("personalFm", {
        preferences: preferencesOf("migu", false),
        providers: claimed,
        neteaseAuthenticated: true,
      }),
    ).toMatchObject({ state: "unavailable", fallback: false });
  });

  it("首页推荐始终由网易云公开能力承接，不因平台路由、登录或兜底关闭而提示", () => {
    const preferences = [
      preferencesOf("netease", false),
      preferencesOf("netease", true),
      preferencesOf("qqmusic", false),
      preferencesOf("kugou", false),
      preferencesOf("kuwo", false),
      preferencesOf("migu", true),
    ];
    for (const preference of preferences) {
      for (const neteaseAuthenticated of [false, true]) {
        expect(
          getOnlineSurfaceAvailability("homeDiscover", {
            preferences: preference,
            providers: [],
            neteaseAuthenticated,
          }),
        ).toMatchObject({
          surface: "homeDiscover",
          state: "available",
          selectedPlatform: preference.preferredPlatform,
          providerPlatform: "netease",
          providerId: "official:netease",
          fallback: preference.preferredPlatform !== "netease",
        });
      }
    }
  });
});
