import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Track } from "@shared/types/player";
import type { OnlineSurfaceAvailability } from "@/platform/android/online/availability";

const mocks = vi.hoisted(() => ({
  surface: null as OnlineSurfaceAvailability | null,
  preferences: { recommend: "preferred" },
  isLoggedIn: false,
  fetchPersonalFm: vi.fn(),
  getSurface: vi.fn(),
}));

vi.mock("@/apis/recommend/netease", () => ({ fetchPersonalFm: mocks.fetchPersonalFm }));
vi.mock("@/platform/android/online/availability", () => ({
  getOnlineSurfaceAvailability: mocks.getSurface,
}));
vi.mock("@/platform/online/preferences", () => ({
  getOnlineRoutingPreferences: () => mocks.preferences,
}));
vi.mock("@/stores/user", () => ({ useUserStore: () => ({ isLoggedIn: mocks.isLoggedIn }) }));

import {
  fetchPersonalFmTracks,
  resolveActivePersonalFmProvider,
  resolvePersonalFmProvider,
} from "./personalFmSource";

const track = (id: string, source: Track["source"]): Track => ({ id, source, title: id }) as Track;

/** 生成可用的私人 FM 表面描述 */
const surface = (
  state: OnlineSurfaceAvailability["state"],
  providerPlatform: OnlineSurfaceAvailability["providerPlatform"],
): OnlineSurfaceAvailability =>
  ({
    surface: "personalFm",
    state,
    selectedPlatform: "kugou",
    feature: "recommend",
    fallback: false,
    ...(state === "available"
      ? { providerPlatform, providerId: `official:${providerPlatform}` }
      : {}),
  }) as OnlineSurfaceAvailability;

beforeEach(() => {
  vi.clearAllMocks();
  mocks.surface = surface("available", "netease");
  mocks.preferences = { recommend: "preferred" };
  mocks.isLoggedIn = false;
  mocks.getSurface.mockImplementation(() => mocks.surface);
  mocks.fetchPersonalFm.mockResolvedValue([track("ne1", "netease")]);
});

describe("私人 FM 提供方解析", () => {
  it("只承认网易云内置提供方", () => {
    expect(resolvePersonalFmProvider("netease")).toBe("netease");
    expect(resolvePersonalFmProvider("kugou")).toBeNull();
    expect(resolvePersonalFmProvider("migu")).toBeNull();
    expect(resolvePersonalFmProvider("kuwo")).toBeNull();
    expect(resolvePersonalFmProvider("qqmusic")).toBeNull();
    expect(resolvePersonalFmProvider(null)).toBeNull();
  });

  it("从实时路由和网易云登录态解析提供方", () => {
    expect(resolveActivePersonalFmProvider()).toBe("netease");
    expect(mocks.getSurface).toHaveBeenCalledExactlyOnceWith("personalFm", {
      preferences: mocks.preferences,
      neteaseAuthenticated: false,
    });
  });

  it("需要登录或未承接时不给提供方", () => {
    mocks.surface = surface("loginRequired", "netease");
    expect(resolveActivePersonalFmProvider()).toBeNull();
    mocks.isLoggedIn = true;
    expect(resolveActivePersonalFmProvider()).toBeNull();
    mocks.surface = surface("unavailable", undefined);
    expect(resolveActivePersonalFmProvider()).toBeNull();
  });

  it("路由意外返回其他平台时按不可用处理", () => {
    mocks.surface = surface("available", "kugou");
    expect(resolveActivePersonalFmProvider()).toBeNull();
  });
});

describe("私人 FM 的统一取曲", () => {
  it("网易云保留模式与场景参数", async () => {
    const options = { mode: "SCENE_RCMD" as const, submode: "FOCUS" as const };
    await expect(fetchPersonalFmTracks("netease", options)).resolves.toEqual([
      track("ne1", "netease"),
    ]);
    expect(mocks.fetchPersonalFm).toHaveBeenCalledExactlyOnceWith(options);
  });

  it("网易云异常直接传播，不伪造曲目", async () => {
    mocks.fetchPersonalFm.mockRejectedValueOnce(new Error("network down"));
    await expect(fetchPersonalFmTracks("netease")).rejects.toThrow("network down");
  });

  it("提供方为空时不调用网易云接口", async () => {
    await expect(fetchPersonalFmTracks(null)).resolves.toEqual([]);
    expect(mocks.fetchPersonalFm).not.toHaveBeenCalled();
  });
});
