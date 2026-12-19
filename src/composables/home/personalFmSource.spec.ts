import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Track } from "@shared/types/player";
import type { OnlineSurfaceAvailability } from "@/platform/android/online/availability";

const mocks = vi.hoisted(() => ({
  surface: null as OnlineSurfaceAvailability | null,
  preferences: { recommend: "preferred" },
  profiles: {} as Record<string, unknown>,
  isLoggedIn: false,
  fetchPersonalFm: vi.fn(),
  getSurface: vi.fn(),
  callKugou: vi.fn(),
  callMigu: vi.fn(),
  kgSongsToTracks: vi.fn(),
}));

vi.mock("@/apis/recommend/netease", () => ({ fetchPersonalFm: mocks.fetchPersonalFm }));
vi.mock("@/platform/android/online/availability", () => ({
  getOnlineSurfaceAvailability: mocks.getSurface,
}));
vi.mock("@/platform/online/preferences", () => ({
  getOnlineRoutingPreferences: () => mocks.preferences,
}));
vi.mock("@/platform/android/online/kugou/api", () => ({ callKugou: mocks.callKugou }));
vi.mock("@/platform/android/online/migu/api", () => ({ callMigu: mocks.callMigu }));
vi.mock("@/utils/format/kugou", () => ({ kgSongsToTracks: mocks.kgSongsToTracks }));
vi.mock("@/stores/data", () => ({
  useDataStore: () => ({ platformProfiles: mocks.profiles }),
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
  mocks.profiles = { kugou: { nickname: "真实账号" } };
  mocks.isLoggedIn = false;
  mocks.getSurface.mockImplementation(() => mocks.surface);
  mocks.fetchPersonalFm.mockResolvedValue([track("ne1", "netease")]);
  mocks.callKugou.mockResolvedValue({ status: 200, body: { songs: [{ id: "raw-k1" }] } });
  mocks.kgSongsToTracks.mockImplementation((songs: unknown[]) =>
    songs.length > 0 ? [track("kg1", "kugou")] : [],
  );
  mocks.callMigu.mockResolvedValue({
    status: 200,
    body: { tracks: [track("mg1", "migu"), track("mg2", "migu")] },
  });
});

describe("私人 FM 提供方解析", () => {
  it("只承认已接入真实取曲后端的平台", () => {
    expect(resolvePersonalFmProvider("netease")).toBe("netease");
    expect(resolvePersonalFmProvider("kugou")).toBe("kugou");
    expect(resolvePersonalFmProvider("migu")).toBe("migu");
    expect(resolvePersonalFmProvider("kuwo")).toBeNull();
    expect(resolvePersonalFmProvider("qqmusic")).toBeNull();
    expect(resolvePersonalFmProvider(null)).toBeNull();
  });

  it("从实时路由和已同步的真实账号资料解析提供方", () => {
    mocks.surface = surface("available", "migu");
    expect(resolveActivePersonalFmProvider()).toBe("migu");
    expect(mocks.getSurface).toHaveBeenCalledExactlyOnceWith("personalFm", {
      preferences: mocks.preferences,
      neteaseAuthenticated: false,
      authenticatedPlatforms: {
        netease: false,
        qqmusic: false,
        kugou: true,
        kuwo: false,
        migu: false,
      },
    });
  });

  it("能力需要登录或未承接时不给提供方，也不猜测平台", () => {
    mocks.surface = surface("loginRequired", "kugou");
    expect(resolveActivePersonalFmProvider()).toBeNull();
    mocks.surface = surface("available", "kugou");
    expect(resolveActivePersonalFmProvider()).toBe("kugou");
    mocks.surface = surface("unavailable", undefined);
    expect(resolveActivePersonalFmProvider()).toBeNull();
  });

  it("路由意外返回未接入的平台时按不可用处理", () => {
    mocks.surface = surface("available", "kuwo");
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
    expect(mocks.callKugou).not.toHaveBeenCalled();
    expect(mocks.callMigu).not.toHaveBeenCalled();
  });

  it("酷狗走官方公开推荐场景并规范化曲目", async () => {
    await expect(fetchPersonalFmTracks("kugou", { mode: "FAMILIAR" })).resolves.toEqual([
      track("kg1", "kugou"),
    ]);
    expect(mocks.callKugou).toHaveBeenCalledExactlyOnceWith("recommend", {
      scene: "personalFm",
    });
    expect(mocks.kgSongsToTracks).toHaveBeenCalledExactlyOnceWith([{ id: "raw-k1" }]);
    expect(mocks.fetchPersonalFm).not.toHaveBeenCalled();
    expect(mocks.callMigu).not.toHaveBeenCalled();
  });

  it("咪咕走官方公开推荐场景并直接返回统一曲目", async () => {
    await expect(fetchPersonalFmTracks("migu", { mode: "FAMILIAR" })).resolves.toEqual([
      track("mg1", "migu"),
      track("mg2", "migu"),
    ]);
    expect(mocks.callMigu).toHaveBeenCalledExactlyOnceWith("recommend", {
      scene: "personalFm",
    });
    expect(mocks.fetchPersonalFm).not.toHaveBeenCalled();
    expect(mocks.callKugou).not.toHaveBeenCalled();
  });

  it("酷狗返回非 200 时明确拒绝，不把错误响应当成空推荐", async () => {
    mocks.callKugou.mockResolvedValueOnce({ status: 403, body: { code: 403 } });
    await expect(fetchPersonalFmTracks("kugou")).rejects.toThrow("酷狗私人 FM 返回异常状态：403");
    expect(mocks.kgSongsToTracks).not.toHaveBeenCalled();
  });

  it("咪咕返回非 200 或网络异常时传播失败，不伪造曲目", async () => {
    mocks.callMigu.mockResolvedValueOnce({ status: 400, body: { code: 400 } });
    await expect(fetchPersonalFmTracks("migu")).rejects.toThrow("咪咕私人 FM 返回异常状态：400");

    mocks.callMigu.mockRejectedValueOnce(new Error("network down"));
    await expect(fetchPersonalFmTracks("migu")).rejects.toThrow("network down");
    expect(mocks.callKugou).not.toHaveBeenCalled();
  });

  it("提供方为空或曲目字段不是数组时安全返回空列表", async () => {
    await expect(fetchPersonalFmTracks(null)).resolves.toEqual([]);
    mocks.callMigu.mockResolvedValueOnce({ status: 200, body: { tracks: null } });
    await expect(fetchPersonalFmTracks("migu")).resolves.toEqual([]);
    mocks.callKugou.mockResolvedValueOnce({ status: 200, body: { songs: "bad" } });
    await expect(fetchPersonalFmTracks("kugou")).resolves.toEqual([]);
    expect(mocks.kgSongsToTracks).toHaveBeenLastCalledWith([]);
    expect(mocks.fetchPersonalFm).not.toHaveBeenCalled();
  });
});
