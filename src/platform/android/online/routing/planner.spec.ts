import { describe, expect, it } from "vitest";
import type { OnlineFeature, OnlineProviderDescriptor } from "@shared/types/online";
import type { OnlineRoutingPreferences } from "@/platform/online/preferences";
import { OFFICIAL_FEATURE_ACCESS } from "./capabilities";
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
  it("只选择偏好平台的官方提供方，不接受插件或网易云兜底", () => {
    const plan = createOnlineRoutingPlan(
      "search",
      deps([
        plugin("zeta", "qqmusic", ["search"]),
        plugin("netease-plugin", "netease", ["search"]),
      ]),
    );
    expect(plan.attempts.map((item) => item.id)).toEqual(["official:qqmusic"]);
    expect(plan.resolution).toEqual({
      feature: "search",
      access: "available",
      platform: "qqmusic",
      providerId: "official:qqmusic",
      fallback: false,
    });
  });

  it("所选公开能力无需登录，且不会因偏好中的网易云兜底改换平台", () => {
    const plan = createOnlineRoutingPlan("search", deps(), { platform: "migu" });
    expect(plan.attempts.map((item) => item.id)).toEqual(["official:migu"]);
    expect(plan.resolution).toMatchObject({
      access: "available",
      platform: "migu",
      fallback: false,
    });
  });

  it("需要登录的官方能力在无真实登录态时明确要求登录，登录后可用", () => {
    const unauthenticated = createOnlineRoutingPlan("recommend", deps(), {
      platform: "kugou",
      recommendScene: "personalFm",
      authenticatedPlatforms: { kugou: false },
    });
    expect(unauthenticated.attempts.map((item) => item.id)).toEqual(["official:kugou"]);
    expect(unauthenticated.resolution).toMatchObject({
      access: "loginRequired",
      platform: "kugou",
      fallback: false,
    });
    const authenticated = createOnlineRoutingPlan("recommend", deps(), {
      platform: "kugou",
      recommendScene: "personalFm",
      authenticatedPlatforms: { kugou: true },
    });
    expect(authenticated.resolution).toMatchObject({
      access: "available",
      platform: "kugou",
      fallback: false,
    });
  });

  it("未注册的官方能力明确隐藏，不伪造可用状态", () => {
    const missing = allFeatures.find(
      (feature) => OFFICIAL_FEATURE_ACCESS.kuwo[feature] === undefined,
    );
    expect(missing).toBeDefined();
    const plan = createOnlineRoutingPlan(missing!, deps(), { platform: "kuwo" });
    expect(plan.attempts).toEqual([]);
    expect(plan.resolution).toEqual({ feature: missing, access: "hidden", fallback: false });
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

  it("同一 recommend 功能按场景分别判定，不能用已接入的每日推荐冒充未接入的首页", () => {
    const hiddenHome = createOnlineRoutingPlan("recommend", deps(), {
      platform: "kugou",
      authenticatedPlatforms: { kugou: true },
      recommendScene: "home",
    });
    expect(hiddenHome.attempts).toEqual([]);
    expect(hiddenHome.resolution).toEqual({
      feature: "recommend",
      access: "hidden",
      fallback: false,
    });
    const daily = createOnlineRoutingPlan("recommend", deps(), {
      platform: "kugou",
      authenticatedPlatforms: { kugou: true },
      recommendScene: "daily",
    });
    expect(daily.resolution).toMatchObject({ access: "available", platform: "kugou" });
  });
});
