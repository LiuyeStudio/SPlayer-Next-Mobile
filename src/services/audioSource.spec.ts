import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Track } from "@shared/types/player";
import { ErrorCode } from "@shared/types/errors";

const mocks = vi.hoisted(() => ({
  netease: vi.fn(),
  qqmusic: vi.fn(),
  kugou: vi.fn(),
  error: vi.fn(),
  lookup: vi.fn(),
  cacheLookup: vi.fn(),
  resolveUrl: vi.fn(),
  findFallback: vi.fn(),
  declarations: [] as { id: string; platform: string; features: string[] }[],
  plugins: [] as {
    manifest: { id: string };
    enabled: boolean;
    status: { state: string; sources: Record<string, { actions: string[] }> };
  }[],
  settings: {
    player: { songLevel: "hq", allowTrialPlay: false },
    system: { cache: { songCache: { enabled: false } } },
  },
}));
vi.mock("@/stores/settings", () => ({
  useSettingsStore: () => mocks.settings,
}));
vi.mock("@/stores/plugins", () => ({ usePluginsStore: () => ({ list: mocks.plugins }) }));
vi.mock("@/platform/android/plugin-host/onlineCapabilities", () => ({
  getDeclaredPluginOnlineProviders: () =>
    mocks.declarations.map((item) => ({
      id: `plugin:${item.id}:${item.platform}`,
      kind: "plugin",
      platform: item.platform,
      features: item.features,
    })),
  supportsDeclaredPluginCapability: (id: string, platform: string, feature: string) =>
    mocks.declarations.some(
      (item) => item.id === id && item.platform === platform && item.features.includes(feature),
    ),
}));
vi.mock("@/platform/android/online/routing/neteaseFallback", () => ({
  findNeteaseFallbackTrack: mocks.findFallback,
}));
vi.mock("@/stores/user", () => ({ useUserStore: () => ({ isLoggedIn: false }) }));
vi.mock("@/apis/song/netease", () => ({ resolveNeteaseUrl: mocks.netease }));
vi.mock("@/apis/song/qqmusic", () => ({ resolveQQMusicUrl: mocks.qqmusic }));
vi.mock("@/apis/song/kugou", () => ({ resolveKugouUrl: mocks.kugou }));
vi.mock("@/utils/errors", () => ({ handleError: mocks.error }));
import { resolveTrackSource } from "./audioSource";

beforeEach(() => {
  vi.clearAllMocks();
  mocks.lookup.mockReset().mockResolvedValue(null);
  mocks.plugins.length = 0;
  mocks.declarations.length = 0;
  mocks.findFallback.mockReset().mockResolvedValue(null);
  mocks.settings.system.cache.songCache.enabled = false;
  Object.assign(window, {
    api: {
      download: { lookup: mocks.lookup },
      cache: { song: { lookup: mocks.cacheLookup } },
      plugins: { resolveUrl: mocks.resolveUrl },
    },
  });
});

describe("优先播放下载文件", () => {
  it("远端流媒体只返回身份占位符，凭据和播放会话由主进程解析", async () => {
    const result = await resolveTrackSource({
      id: "server:remote",
      source: "streaming",
      serverId: "server",
      originalId: "remote",
      title: "歌曲",
      artists: [],
      duration: 1000,
    });
    expect(result?.source).toBe("streaming://server/remote");
  });
  it("命中下载后跳过缓存和在线地址解析", async () => {
    mocks.settings.system.cache.songCache.enabled = true;
    mocks.lookup.mockResolvedValueOnce("C:/downloads/song.flac");
    const track: Track = { id: "1", title: "test", source: "netease", artists: [], duration: 1000 };
    expect(await resolveTrackSource(track)).toEqual({
      source: "C:/downloads/song.flac",
      fromCache: false,
      provider: "download",
    });
    expect(mocks.lookup).toHaveBeenCalledExactlyOnceWith({ source: "netease", id: "1" });
    expect(mocks.cacheLookup).not.toHaveBeenCalled();
    expect(mocks.netease).not.toHaveBeenCalled();
  });

  it("流媒体下载按服务器身份查询，并跳过远端地址解析", async () => {
    mocks.lookup.mockResolvedValueOnce("C:/downloads/stream.flac");
    await resolveTrackSource({
      id: "song",
      source: "streaming",
      serverId: "server",
      originalId: "remote",
      title: "stream",
      artists: [],
      duration: 1000,
    });
    expect(mocks.lookup).toHaveBeenCalledExactlyOnceWith({
      source: "streaming",
      id: "song",
      serverId: "server",
      originalId: "remote",
    });
  });

  it("下载查询异常时继续在线解析", async () => {
    mocks.lookup.mockRejectedValueOnce(new Error("database error"));
    mocks.netease.mockResolvedValueOnce({
      available: true,
      url: "https://music/song",
      isTrial: false,
    });
    const result = await resolveTrackSource({
      id: "1",
      source: "netease",
      title: "test",
      artists: [],
      duration: 1000,
    });
    expect(result?.source).toBe("https://music/song");
    expect(mocks.netease).toHaveBeenCalledOnce();
  });
});

describe("音源解析失败原因", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });
  it.each(["netease", "qqmusic", "kugou"] as const)(
    "%s API 异常不会被无插件覆盖",
    async (source) => {
      mocks[source].mockRejectedValueOnce(new Error("fetch failed"));
      const onError = vi.fn();
      const track: Track = { id: "1", title: "test", source, artists: [], duration: 1000 };
      expect(await resolveTrackSource(track, { silent: true, onError })).toBeNull();
      expect(onError).toHaveBeenCalledExactlyOnceWith(ErrorCode.NETWORK_ERROR);
      expect(mocks.error).not.toHaveBeenCalled();
    },
  );
  it("歌曲无版权仍保留单曲错误", async () => {
    mocks.netease.mockResolvedValueOnce({
      available: false,
      errorCode: ErrorCode.NETEASE_UNAVAILABLE,
    });
    await resolveTrackSource({
      id: "1",
      title: "test",
      source: "netease",
      artists: [],
      duration: 1000,
    });
    expect(mocks.error).toHaveBeenCalledExactlyOnceWith(ErrorCode.NETEASE_UNAVAILABLE);
  });
});

/** 构造一个已就绪且支持取址的插件信息 */
const readyPlugin = (id: string, source = "tx") => ({
  manifest: { id },
  enabled: true,
  status: { state: "ready", sources: { [source]: { actions: ["musicUrl"] } } },
});

/** 为测试插件登记已声明的在线能力 */
const declare = (id: string, platform: string, features: string[] = ["search", "songUrl"]) => {
  mocks.declarations.push({ id, platform, features });
};

/** 需要插件兜底的 QQ 音乐曲目 */
const qqTrack: Track = {
  id: "0039MnYb0qxYhV",
  title: "晴天",
  source: "qqmusic",
  artists: [{ name: "周杰伦" }],
  duration: 269000,
};

describe("插件候选并发取址", () => {
  it("候选插件同时发起请求，最快返回可用地址的插件胜出", async () => {
    mocks.plugins.push(readyPlugin("slow"), readyPlugin("fast"));
    declare("slow", "qqmusic");
    declare("fast", "qqmusic");
    let releaseSlow!: (value: { url: string }) => void;
    mocks.resolveUrl.mockImplementation(({ pluginId }: { pluginId: string }) => {
      if (pluginId === "fast") return Promise.resolve({ url: "https://fast/song.mp3" });
      return new Promise((resolve) => {
        releaseSlow = resolve;
      });
    });
    const result = await resolveTrackSource(qqTrack);
    expect(result).toEqual({
      source: "https://fast/song.mp3",
      fromCache: false,
      provider: "plugin",
      pluginId: "fast",
    });
    expect(mocks.resolveUrl).toHaveBeenCalledTimes(2);
    releaseSlow({ url: "https://slow/song.mp3" });
    await Promise.resolve();
    expect(result?.source).toBe("https://fast/song.mp3");
    expect(result?.pluginId).toBe("fast");
  });

  it("插件返回空地址时继续等待其他候选", async () => {
    mocks.plugins.push(readyPlugin("empty"), readyPlugin("ok"));
    declare("empty", "qqmusic");
    declare("ok", "qqmusic");
    mocks.resolveUrl.mockImplementation(async ({ pluginId }: { pluginId: string }) =>
      pluginId === "ok" ? { url: "https://ok/song.mp3" } : {},
    );
    const result = await resolveTrackSource(qqTrack);
    expect(result?.pluginId).toBe("ok");
    expect(result?.source).toBe("https://ok/song.mp3");
  });

  it("跳过本轮已失败的插件，只请求剩余候选", async () => {
    mocks.plugins.push(readyPlugin("p1"), readyPlugin("p2"));
    declare("p1", "qqmusic");
    declare("p2", "qqmusic");
    mocks.resolveUrl.mockResolvedValue({ url: "https://p2/song.mp3" });
    const result = await resolveTrackSource(qqTrack, { skipPluginIds: ["p1"] });
    expect(mocks.resolveUrl).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ pluginId: "p2", source: "tx" }),
    );
    expect(result?.pluginId).toBe("p2");
  });

  it("全部候选都取址失败时返回解析失败并汇总每个插件的原因", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    mocks.plugins.push(readyPlugin("p1"), readyPlugin("p2"));
    declare("p1", "qqmusic");
    declare("p2", "qqmusic");
    mocks.resolveUrl.mockRejectedValue(new Error("request timeout"));
    const onError = vi.fn();
    const result = await resolveTrackSource(qqTrack, {
      silent: true,
      skipOfficialOnline: true,
      onError,
    });
    expect(result).toBeNull();
    expect(onError).toHaveBeenCalledExactlyOnceWith(ErrorCode.URL_RESOLVE_FAILED);
    const output = warn.mock.calls.map((call) => call.map(String).join(" ")).join("\n");
    expect(output).toContain("所有后端均失败");
    expect(output).toContain("p1: request timeout");
    expect(output).toContain("p2: request timeout");
    warn.mockRestore();
  });
});

/** 网易云来源的曲目 */
const neteaseTrack: Track = {
  id: "123456",
  title: "七里香",
  source: "netease",
  artists: [{ name: "周杰伦" }],
  duration: 299_000,
};

/** 由插件搜索命中的网易云曲目，插件本身可能已失效 */
const pluginNeteaseTrack: Track = {
  ...neteaseTrack,
  source: "plugin",
  plugin: {
    pluginId: "gone",
    source: "wy",
    musicInfo: { id: "123456", name: "七里香", singer: "周杰伦" },
  },
};

describe("会员曲目的取址结论", () => {
  it("官方判定需要会员时优先使用插件给出的直链", async () => {
    mocks.plugins.push(readyPlugin("p1", "wy"));
    declare("p1", "netease");
    mocks.netease.mockResolvedValueOnce({
      available: false,
      errorCode: ErrorCode.NETEASE_VIP_REQUIRED,
    });
    mocks.resolveUrl.mockResolvedValueOnce({ url: "https://p1/vip.mp3" });

    await expect(resolveTrackSource(neteaseTrack)).resolves.toEqual({
      source: "https://p1/vip.mp3",
      fromCache: false,
      provider: "plugin",
      pluginId: "p1",
    });
  });

  it("官方判定需要会员且没有可用插件时给出会员错误码", async () => {
    mocks.netease.mockResolvedValueOnce({
      available: false,
      errorCode: ErrorCode.NETEASE_VIP_REQUIRED,
    });
    const onError = vi.fn();

    await expect(resolveTrackSource(neteaseTrack, { silent: true, onError })).resolves.toBeNull();
    expect(onError).toHaveBeenCalledExactlyOnceWith(ErrorCode.NETEASE_VIP_REQUIRED);
  });

  it("插件来源的网易云曲目在插件失效后回落官方并给出会员结论", async () => {
    mocks.netease.mockResolvedValueOnce({
      available: false,
      errorCode: ErrorCode.NETEASE_VIP_REQUIRED,
    });
    const onError = vi.fn();

    await expect(
      resolveTrackSource(pluginNeteaseTrack, { silent: true, onError }),
    ).resolves.toBeNull();
    expect(onError).toHaveBeenCalledExactlyOnceWith(ErrorCode.NETEASE_VIP_REQUIRED);
  });

  it("插件来源的网易云曲目在插件失效后使用官方地址", async () => {
    mocks.netease.mockResolvedValueOnce({
      available: true,
      url: "https://m/official.mp3",
      isTrial: false,
    });

    await expect(resolveTrackSource(pluginNeteaseTrack)).resolves.toEqual({
      source: "https://m/official.mp3",
      fromCache: false,
      provider: "official",
    });
  });
});

describe("在线能力声明与自动兜底", () => {
  it("未声明取址能力的插件不会接管官方失败", async () => {
    mocks.plugins.push(readyPlugin("legacy"));
    mocks.qqmusic.mockRejectedValueOnce(new Error("fetch failed"));
    const onError = vi.fn();

    await expect(resolveTrackSource(qqTrack, { silent: true, onError })).resolves.toBeNull();
    expect(onError).toHaveBeenCalledExactlyOnceWith(ErrorCode.NETWORK_ERROR);
    expect(mocks.resolveUrl).not.toHaveBeenCalled();
  });

  it("插件取址声明被宿主拒绝时不把它当作可用提供方", async () => {
    mocks.plugins.push(readyPlugin("declared"));
    declare("declared", "qqmusic", ["search"]);
    mocks.qqmusic.mockRejectedValueOnce(new Error("fetch failed"));

    await expect(resolveTrackSource(qqTrack, { silent: true })).resolves.toBeNull();
    expect(mocks.resolveUrl).not.toHaveBeenCalled();
  });

  it("官方与已声明插件都失败后使用网易云同名曲兜底", async () => {
    mocks.qqmusic.mockRejectedValueOnce(new Error("fetch failed"));
    mocks.findFallback.mockResolvedValueOnce(neteaseTrack);
    mocks.netease.mockResolvedValueOnce({
      available: true,
      url: "https://m/fallback.mp3",
      isTrial: false,
    });

    await expect(resolveTrackSource(qqTrack)).resolves.toEqual({
      source: "https://m/fallback.mp3",
      fromCache: false,
      provider: "official",
    });
    expect(mocks.findFallback).toHaveBeenCalledExactlyOnceWith(qqTrack);
  });

  it("网易云兜底只找到试听且未开启试听时返回对应错误", async () => {
    mocks.qqmusic.mockRejectedValueOnce(new Error("fetch failed"));
    mocks.findFallback.mockResolvedValueOnce(neteaseTrack);
    mocks.netease.mockResolvedValueOnce({
      available: true,
      url: "https://m/trial.mp3",
      isTrial: true,
    });
    const onError = vi.fn();

    await expect(resolveTrackSource(qqTrack, { silent: true, onError })).resolves.toBeNull();
    expect(onError).toHaveBeenCalledExactlyOnceWith(ErrorCode.NETEASE_TRIAL_DISABLED);
  });

  it("开启试听时返回兜底试听并标记试听来源", async () => {
    mocks.settings.player.allowTrialPlay = true;
    mocks.qqmusic.mockRejectedValueOnce(new Error("fetch failed"));
    mocks.findFallback.mockResolvedValueOnce(neteaseTrack);
    mocks.netease.mockResolvedValueOnce({
      available: true,
      url: "https://m/trial.mp3",
      isTrial: true,
    });

    await expect(resolveTrackSource(qqTrack)).resolves.toEqual({
      source: "https://m/trial.mp3",
      fromCache: false,
      provider: "trial",
    });
    mocks.settings.player.allowTrialPlay = false;
  });
});
