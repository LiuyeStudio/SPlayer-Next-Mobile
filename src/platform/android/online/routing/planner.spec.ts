import { describe, expect, it } from "vitest";
import type { OnlineFeature, OnlineProviderDescriptor } from "@shared/types/online";
import type { OnlineRoutingPreferences } from "@/platform/online/preferences";
import { createOnlineRoutingPlan } from "./planner";

const preferences: OnlineRoutingPreferences = {
  preferredPlatform: "qqmusic",
  fallbackToNetease: true,
};
const plugin = (
  id: string,
  platform: OnlineProviderDescriptor["platform"],
  features: OnlineProviderDescriptor["features"],
): OnlineProviderDescriptor => ({
  id: `plugin:${id}:${platform}`,
  kind: "plugin",
  platform,
  features,
});
const deps = (providers: OnlineProviderDescriptor[] = []) => ({
  getPreferences: () => preferences,
  getPluginProviders: () => providers,
});
const allFeatures: OnlineFeature[] = [
  "search",
  "songUrl",
  "songDetail",
  "lyrics",
  "comments",
  "cover",
  "album",
  "artist",
  "playlist",
  "recommend",
  "user",
];

describe("在线功能路由计划", () => {
  it("四家非网易云平台只选择偏好平台上显式声明能力的实时插件", () => {
    const plan = createOnlineRoutingPlan(
      "search",
      deps([
        plugin("zeta", "qqmusic", ["search"]),
        plugin("netease-plugin", "netease", ["search"]),
      ]),
    );
    expect(plan.attempts.map((item) => item.id)).toEqual(["plugin:zeta:qqmusic"]);
    expect(plan.resolution).toEqual({
      feature: "search",
      access: "available",
      platform: "qqmusic",
      providerId: "plugin:zeta:qqmusic",
      fallback: false,
    });
  });

  it("四家非网易云平台没有声明插件时隐藏，不退官方或网易云兜底", () => {
    for (const platform of ["qqmusic", "kugou", "kuwo", "migu"] as const) {
      const plan = createOnlineRoutingPlan(
        "search",
        deps([plugin("other-platform", "netease", ["search"])]),
        { platform },
      );
      expect(plan.attempts).toEqual([]);
      expect(plan.resolution).toEqual({ feature: "search", access: "hidden", fallback: false });
    }
  });

  it("插件仅声明的能力可路由，缺少该能力时仍隐藏", () => {
    const providers = [plugin("partial", "migu", ["search", "lyrics"])];
    const plan = createOnlineRoutingPlan("songUrl", deps(providers), { platform: "migu" });
    expect(plan.attempts).toEqual([]);
    expect(plan.resolution).toEqual({ feature: "songUrl", access: "hidden", fallback: false });
    const lyrics = createOnlineRoutingPlan("lyrics", deps(providers), { platform: "migu" });
    expect(lyrics.attempts.map((item) => item.id)).toEqual(["plugin:partial:migu"]);
    expect(lyrics.resolution).toMatchObject({ access: "available", platform: "migu" });
  });

  it("插件未公开 recommend 与 user 时不冒充已支持，也不要求平台登录", () => {
    const providers = [plugin("all-features", "kugou", [...allFeatures])];
    for (const feature of ["recommend", "user"] as const) {
      const plan = createOnlineRoutingPlan(feature, deps(providers), {
        platform: "kugou",
        authenticatedPlatforms: { kugou: true },
      });
      expect(plan.attempts).toEqual([]);
      expect(plan.resolution).toEqual({ feature, access: "hidden", fallback: false });
    }
  });

  it("插件能力不改变网易云官方门户与真实登录判断", () => {
    const plan = createOnlineRoutingPlan(
      "search",
      deps([plugin("netease-plugin", "netease", ["search"])]),
      { platform: "netease" },
    );
    expect(plan.attempts.map((item) => item.id)).toEqual(["official:netease"]);
    expect(plan.resolution).toMatchObject({
      access: "available",
      platform: "netease",
      providerId: "official:netease",
    });
  });

  it("个性化场景即使能力可公开访问也要求真实登录", () => {
    const guest = createOnlineRoutingPlan("recommend", deps(), {
      platform: "netease",
      neteaseAuthenticated: false,
      requiresAuthentication: true,
      recommendScene: "personalFm",
    });
    expect(guest.resolution).toMatchObject({
      access: "loginRequired",
      platform: "netease",
    });
    const home = createOnlineRoutingPlan("recommend", deps(), {
      platform: "netease",
      neteaseAuthenticated: false,
      requiresAuthentication: false,
      recommendScene: "home",
    });
    expect(home.resolution).toMatchObject({
      access: "available",
      platform: "netease",
    });
  });
});
