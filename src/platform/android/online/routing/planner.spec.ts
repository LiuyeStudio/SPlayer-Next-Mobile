import { describe, expect, it } from "vitest";
import type { OnlineProviderDescriptor } from "@shared/types/online";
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

describe("在线功能路由计划", () => {
  it("优先偏好平台，按插件 id 排列，再保留网易云兜底", () => {
    const plan = createOnlineRoutingPlan(
      "search",
      deps([
        plugin("zeta", "qqmusic", ["search"]),
        plugin("alpha", "qqmusic", ["search"]),
        plugin("netease-plugin", "netease", ["search"]),
      ]),
    );
    expect(plan.attempts.map((item) => item.id)).toEqual([
      "official:qqmusic",
      "plugin:alpha:qqmusic",
      "plugin:zeta:qqmusic",
      "official:netease",
    ]);
    expect(plan.resolution).toEqual({
      feature: "search",
      access: "available",
      platform: "qqmusic",
      providerId: "official:qqmusic",
      fallback: false,
    });
  });

  it("当前平台缺少功能时真实声明且可执行的能力排在兜底前", () => {
    const plan = createOnlineRoutingPlan(
      "songUrl",
      deps([plugin("url-plugin", "migu", ["songUrl"]), plugin("cover-only", "migu", ["cover"])]),
      { platform: "migu" },
    );
    expect(plan.attempts.map((item) => item.id)).toEqual([
      "plugin:url-plugin:migu",
      "official:netease",
    ]);
    expect(plan.resolution.platform).toBe("migu");
    expect(plan.resolution.providerId).toBe("plugin:url-plugin:migu");
    expect(plan.resolution.fallback).toBe(false);
  });

  it("宿主没有执行器的插件声明不能把功能变成可用", () => {
    const plan = createOnlineRoutingPlan(
      "lyrics",
      deps([plugin("lyrics-claim", "qqmusic", ["lyrics"])]),
      { platform: "qqmusic" },
    );
    expect(plan.attempts.map((item) => item.id)).toEqual(["official:netease"]);
    expect(plan.resolution).toEqual({
      feature: "lyrics",
      access: "available",
      platform: "netease",
      providerId: "official:netease",
      fallback: true,
    });
  });

  it("已声明评论能力的插件排在同平台网易云兜底之前", () => {
    const plan = createOnlineRoutingPlan(
      "comments",
      deps([plugin("comments-plugin", "qqmusic", ["comments"])]),
      { platform: "qqmusic" },
    );
    expect(plan.attempts.map((item) => item.id)).toEqual([
      "plugin:comments-plugin:qqmusic",
      "official:netease",
    ]);
    expect(plan.resolution).toEqual({
      feature: "comments",
      access: "available",
      platform: "qqmusic",
      providerId: "plugin:comments-plugin:qqmusic",
      fallback: false,
    });
  });

  it("功能无提供方且关闭兜底时隐藏能力", () => {
    const plan = createOnlineRoutingPlan(
      "songUrl",
      {
        getPreferences: () => ({ ...preferences, fallbackToNetease: false }),
        getPluginProviders: () => [plugin("search-only", "migu", ["search"])],
      },
      { platform: "migu" },
    );
    expect(plan.attempts).toEqual([]);
    expect(plan.resolution).toEqual({ feature: "songUrl", access: "hidden", fallback: false });
  });

  it("网易云用户功能未登录时要求登录，登录后可用", () => {
    const unauthenticated = createOnlineRoutingPlan("user", deps(), {
      platform: "netease",
      neteaseAuthenticated: false,
    });
    expect(unauthenticated.resolution).toMatchObject({
      access: "loginRequired",
      platform: "netease",
      fallback: false,
    });
    const authenticated = createOnlineRoutingPlan("user", deps(), {
      platform: "netease",
      neteaseAuthenticated: true,
    });
    expect(authenticated.resolution).toMatchObject({
      access: "available",
      platform: "netease",
      fallback: false,
    });
  });
});
