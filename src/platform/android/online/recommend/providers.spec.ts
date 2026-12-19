import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Track } from "@shared/types/player";
import type { KGSong } from "@shared/types/platform/kugou";

const mocks = vi.hoisted(() => ({
  fetchPersonalFm: vi.fn(),
  fetchKugouEverydayRecommend: vi.fn(),
  readKugouPersonalSession: vi.fn(),
  kgSongsToTracks: vi.fn(),
  getOnlineSurfaceAvailability: vi.fn(),
  getOnlineRoutingPreferences: vi.fn(() => ({
    preferredPlatform: "netease" as const,
    fallbackToNetease: true,
  })),
  neteaseLoggedIn: false,
}));

vi.mock("@/apis/recommend/netease", () => ({ fetchPersonalFm: mocks.fetchPersonalFm }));
vi.mock("../kugou/endpoints/recommend", () => ({
  fetchKugouEverydayRecommend: mocks.fetchKugouEverydayRecommend,
}));
vi.mock("../kugou/recommend/session", () => ({
  readKugouPersonalSession: mocks.readKugouPersonalSession,
}));
vi.mock("@/utils/format/kugou", () => ({ kgSongsToTracks: mocks.kgSongsToTracks }));
vi.mock("@/platform/online/preferences", () => ({
  getOnlineRoutingPreferences: mocks.getOnlineRoutingPreferences,
}));
vi.mock("@/stores/user", () => ({
  useUserStore: () => ({
    get isLoggedIn() {
      return mocks.neteaseLoggedIn;
    },
  }),
}));
vi.mock("../availability", () => ({
  getOnlineSurfaceAvailability: mocks.getOnlineSurfaceAvailability,
}));

import {
  fetchKugouDailyTracks,
  fetchPersonalFmTracks,
  resolveActivePersonalFmProvider,
  resolveHomeDailyProvider,
  resolvePersonalFmProvider,
} from "./index";

const tracks = [{ id: "track-1", title: "曲目一" }] as unknown as Track[];

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getOnlineRoutingPreferences.mockReturnValue({
    preferredPlatform: "netease",
    fallbackToNetease: true,
  });
  mocks.neteaseLoggedIn = false;
});

describe("私人 FM 提供方", () => {
  it("仅网易云具备真实私人 FM 提供方", () => {
    expect(resolvePersonalFmProvider("netease")).toBe("netease");
    for (const platform of ["qqmusic", "kugou", "kuwo", "migu", undefined] as const) {
      expect(resolvePersonalFmProvider(platform)).toBeNull();
    }
  });

  it("网易云可用时按模式选项请求私人 FM", async () => {
    mocks.fetchPersonalFm.mockResolvedValue(tracks);

    await expect(fetchPersonalFmTracks("netease", { mode: "EXPLORE" })).resolves.toBe(tracks);
    expect(mocks.fetchPersonalFm).toHaveBeenCalledExactlyOnceWith({ mode: "EXPLORE" });
  });

  it("没有提供方时静默返回空列表且不发起网络请求", async () => {
    await expect(fetchPersonalFmTracks(null, { mode: "DEFAULT" })).resolves.toEqual([]);
    expect(mocks.fetchPersonalFm).not.toHaveBeenCalled();
  });

  it("按路由偏好与真实登录态解析当前可用的提供方", () => {
    mocks.getOnlineSurfaceAvailability.mockReturnValue({
      state: "available",
      providerPlatform: "netease",
    });
    mocks.neteaseLoggedIn = true;
    expect(resolveActivePersonalFmProvider()).toBe("netease");
    expect(mocks.getOnlineSurfaceAvailability).toHaveBeenCalledWith(
      "personalFm",
      expect.objectContaining({ neteaseAuthenticated: true }),
    );

    mocks.getOnlineSurfaceAvailability.mockReturnValue({
      state: "loginRequired",
      providerPlatform: "netease",
    });
    expect(resolveActivePersonalFmProvider()).toBeNull();

    mocks.getOnlineSurfaceAvailability.mockReturnValue({
      state: "available",
      providerPlatform: "kugou",
    });
    expect(resolveActivePersonalFmProvider()).toBeNull();
  });
});

describe("首页每日推荐提供方", () => {
  it("仅酷狗有额外可确认的每日推荐后端", () => {
    expect(resolveHomeDailyProvider("kugou")).toBe("kugou");
    expect(resolveHomeDailyProvider("netease")).toBeNull();
    for (const platform of ["qqmusic", "kuwo", "migu", undefined] as const) {
      expect(resolveHomeDailyProvider(platform)).toBeNull();
    }
  });

  it("酷狗已登录时复用每日歌曲接口并归一化为曲目", async () => {
    const session = { userId: "123", token: "cookie-token" };
    const songs = [{ hash: "h1" }] as unknown as KGSong[];
    mocks.readKugouPersonalSession.mockResolvedValue(session);
    mocks.fetchKugouEverydayRecommend.mockResolvedValue({ songs, sources: ["data.songs"] });
    mocks.kgSongsToTracks.mockReturnValue(tracks);

    await expect(fetchKugouDailyTracks()).resolves.toBe(tracks);
    expect(mocks.fetchKugouEverydayRecommend).toHaveBeenCalledExactlyOnceWith(session);
    expect(mocks.kgSongsToTracks).toHaveBeenCalledExactlyOnceWith(songs);
  });

  it("酷狗未登录时直接返回空列表且不请求推荐接口", async () => {
    mocks.readKugouPersonalSession.mockResolvedValue(null);

    await expect(fetchKugouDailyTracks()).resolves.toEqual([]);
    expect(mocks.fetchKugouEverydayRecommend).not.toHaveBeenCalled();
  });

  it("推荐接口失败时静默降级为空列表，不抛出错误", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    mocks.readKugouPersonalSession.mockResolvedValue({ userId: "123", token: "cookie-token" });
    mocks.fetchKugouEverydayRecommend.mockRejectedValue(new Error("network down"));

    await expect(fetchKugouDailyTracks()).resolves.toEqual([]);
    expect(warn).toHaveBeenCalledOnce();
    expect(mocks.kgSongsToTracks).not.toHaveBeenCalled();
  });
});
