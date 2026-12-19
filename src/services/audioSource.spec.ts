import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Track } from "@shared/types/player";
import { ErrorCode } from "@shared/types/errors";

const mocks = vi.hoisted(() => ({
  netease: vi.fn(),
  error: vi.fn(),
  lookup: vi.fn(),
  cacheLookup: vi.fn(),
  resolveUrl: vi.fn(),
  callPluginPlatform: vi.fn(),
  findFallback: vi.fn(),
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
vi.mock("@/platform/android/online/routing/neteaseFallback", () => ({
  findNeteaseFallbackTrack: mocks.findFallback,
}));
vi.mock("@/stores/user", () => ({ useUserStore: () => ({ isLoggedIn: false }) }));
vi.mock("@/apis/song/netease", () => ({ resolveNeteaseUrl: mocks.netease }));
vi.mock("@/platform/android/online/plugin/provider", () => ({
  callPluginPlatform: mocks.callPluginPlatform,
}));
vi.mock("@/utils/errors", () => ({ handleError: mocks.error }));
import { resolveTrackSource } from "./audioSource";

beforeEach(() => {
  vi.clearAllMocks();
  mocks.netease.mockReset();
  mocks.resolveUrl.mockReset();
  mocks.callPluginPlatform.mockReset().mockResolvedValue({
    status: 404,
    body: { code: 404, message: "没有可用的插件" },
  });
  mocks.error.mockReset();
  mocks.cacheLookup.mockReset();
  mocks.lookup.mockReset().mockResolvedValue(null);
  mocks.plugins.length = 0;
  mocks.findFallback.mockReset().mockResolvedValue(null);
  mocks.settings.player.allowTrialPlay = false;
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
    "%s 没有可用音源时保留明确错误",
    async (source) => {
      if (source === "netease") {
        mocks[source].mockRejectedValueOnce(new Error("fetch failed"));
      }
      const onError = vi.fn();
      const track: Track = { id: "1", title: "test", source, artists: [], duration: 1000 };
      expect(await resolveTrackSource(track, { silent: true, onError })).toBeNull();
      expect(onError).toHaveBeenCalledExactlyOnceWith(
        source === "netease" ? ErrorCode.NETWORK_ERROR : ErrorCode.URL_RESOLVE_FAILED,
      );
      if (source !== "netease") {
        expect(mocks.callPluginPlatform).toHaveBeenCalledExactlyOnceWith(
          source,
          "song_url",
          expect.any(Object),
        );
      }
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

/** 需要插件兜底的 QQ 音乐曲目 */
const qqTrack: Track = {
  id: "0039MnYb0qxYhV",
  title: "晴天",
  source: "qqmusic",
  artists: [{ name: "周杰伦" }],
  duration: 269000,
};

describe("非网易云仅在插件声明 songUrl 后取址", () => {
  it.each([
    {
      source: "qqmusic",
      track: qqTrack,
      params: { mid: qqTrack.id, mediaMid: undefined, level: "hq" },
    },
    {
      source: "kugou",
      track: {
        id: "hash-1",
        title: "酷狗歌曲",
        source: "kugou",
        extId: "audio-1",
        album: { id: "album-1" },
        artists: [],
        duration: 1000,
      },
      params: { hash: "hash-1", audioId: "audio-1", albumId: "album-1", level: "hq" },
    },
    {
      source: "kuwo",
      track: { id: "rid-1", title: "酷我歌曲", source: "kuwo", artists: [], duration: 1000 },
      params: { rid: "rid-1" },
    },
    {
      source: "migu",
      track: {
        id: "song-1",
        title: "咪咕歌曲",
        source: "migu",
        mediaId: "content-1",
        extId: "copyright-1",
        artists: [],
        duration: 1000,
      },
      params: { songId: "song-1", contentId: "content-1", copyrightId: "copyright-1", level: "hq" },
    },
  ] as const)("$source 使用声明通道并携带平台参数", async ({ source, track, params }) => {
    mocks.callPluginPlatform.mockResolvedValueOnce({
      status: 200,
      body: { code: 200, data: { url: "https://plugin/song.mp3", quality: "flac" } },
    });

    await expect(resolveTrackSource(track as Track)).resolves.toEqual({
      source: "https://plugin/song.mp3",
      fromCache: false,
      provider: "plugin",
    });
    expect(mocks.callPluginPlatform).toHaveBeenCalledExactlyOnceWith(source, "song_url", params);
    expect(mocks.resolveUrl).not.toHaveBeenCalled();
  });

  it("没有声明能力的插件返回不可用，不借官方直连接管", async () => {
    const onError = vi.fn();
    await expect(
      resolveTrackSource(qqTrack, { silent: true, onError, skipOfficialOnline: true }),
    ).resolves.toBeNull();
    expect(onError).toHaveBeenCalledExactlyOnceWith(ErrorCode.URL_RESOLVE_FAILED);
    expect(mocks.callPluginPlatform).toHaveBeenCalledOnce();
    expect(mocks.resolveUrl).not.toHaveBeenCalled();
    expect(mocks.findFallback).not.toHaveBeenCalled();
    expect(mocks.netease).not.toHaveBeenCalled();
  });

  it("插件业务错误不冒充可用地址", async () => {
    mocks.callPluginPlatform.mockResolvedValueOnce({
      status: 200,
      body: { code: 403, message: "版权受限" },
    });
    const onError = vi.fn();

    await expect(resolveTrackSource(qqTrack, { silent: true, onError })).resolves.toBeNull();
    expect(onError).toHaveBeenCalledExactlyOnceWith(ErrorCode.URL_RESOLVE_FAILED);
  });

  it("插件调用异常归一为取址失败且不回落官方接口", async () => {
    mocks.callPluginPlatform.mockRejectedValueOnce(new Error("plugin offline"));
    const onError = vi.fn();

    await expect(resolveTrackSource(qqTrack, { silent: true, onError })).resolves.toBeNull();
    expect(onError).toHaveBeenCalledExactlyOnceWith(ErrorCode.URL_RESOLVE_FAILED);
    expect(mocks.netease).not.toHaveBeenCalled();
  });

  it("未开启试听时拒绝插件返回的试听地址", async () => {
    mocks.callPluginPlatform.mockResolvedValueOnce({
      status: 200,
      body: { code: 200, data: { url: "https://plugin/trial.mp3", isTrial: true } },
    });
    const onError = vi.fn();

    await expect(resolveTrackSource(qqTrack, { silent: true, onError })).resolves.toBeNull();
    expect(onError).toHaveBeenCalledExactlyOnceWith(ErrorCode.URL_RESOLVE_FAILED);
  });

  it("开启试听时返回插件试听地址且不缓存", async () => {
    mocks.settings.player.allowTrialPlay = true;
    mocks.settings.system.cache.songCache.enabled = true;
    mocks.callPluginPlatform.mockResolvedValueOnce({
      status: 200,
      body: { code: 200, data: { url: "https://plugin/trial.mp3", isTrial: true } },
    });

    const result = await resolveTrackSource(qqTrack);
    expect(result).toEqual({
      source: "https://plugin/trial.mp3",
      refreshAt: undefined,
      fromCache: false,
      provider: "trial",
      pluginId: undefined,
    });
    expect(result?.cacheRequest).toBeUndefined();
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

  it("网易云登录失效时尝试插件取址并返回插件地址", async () => {
    mocks.plugins.push(readyPlugin("wy-plugin", "wy"));
    mocks.netease.mockResolvedValueOnce({
      available: false,
      errorCode: ErrorCode.NETEASE_LOGIN_EXPIRED,
    });
    mocks.resolveUrl.mockResolvedValueOnce({ url: "https://wy/login.mp3" });

    await expect(resolveTrackSource(neteaseTrack)).resolves.toEqual({
      source: "https://wy/login.mp3",
      fromCache: false,
      provider: "plugin",
      pluginId: "wy-plugin",
    });
    expect(mocks.resolveUrl).toHaveBeenCalledWith(
      expect.objectContaining({ pluginId: "wy-plugin", source: "wy" }),
    );
  });

  it("网易云无版权时尝试插件取址并返回插件地址", async () => {
    mocks.plugins.push(readyPlugin("wy-plugin", "wy"));
    mocks.netease.mockResolvedValueOnce({
      available: false,
      errorCode: ErrorCode.NETEASE_UNAVAILABLE,
    });
    mocks.resolveUrl.mockResolvedValueOnce({ url: "https://wy/copyright.mp3" });

    await expect(resolveTrackSource(neteaseTrack)).resolves.toEqual({
      source: "https://wy/copyright.mp3",
      fromCache: false,
      provider: "plugin",
      pluginId: "wy-plugin",
    });
  });

  it("非会员曲目的官方地址可用时不调用插件", async () => {
    mocks.plugins.push(readyPlugin("wy-plugin", "wy"));
    mocks.netease.mockResolvedValueOnce({
      available: true,
      url: "https://m/normal.mp3",
      isTrial: false,
    });

    await expect(resolveTrackSource(neteaseTrack)).resolves.toEqual({
      source: "https://m/normal.mp3",
      fromCache: false,
      provider: "official",
    });
    expect(mocks.resolveUrl).not.toHaveBeenCalled();
  });

  it("官方只返回试听地址时先由插件提供完整地址", async () => {
    mocks.plugins.push(readyPlugin("wy-plugin", "wy"));
    mocks.netease.mockResolvedValueOnce({
      available: true,
      url: "https://m/trial.mp3",
      isTrial: true,
    });
    mocks.resolveUrl.mockResolvedValueOnce({ url: "https://wy/full.mp3" });

    await expect(resolveTrackSource(neteaseTrack)).resolves.toEqual({
      source: "https://wy/full.mp3",
      fromCache: false,
      provider: "plugin",
      pluginId: "wy-plugin",
    });
  });

  it("候选插件失败后继续等待下一个候选返回地址", async () => {
    mocks.plugins.push(readyPlugin("broken", "wy"), readyPlugin("healthy", "wy"));
    mocks.netease.mockResolvedValueOnce({
      available: false,
      errorCode: ErrorCode.NETEASE_VIP_REQUIRED,
    });
    mocks.resolveUrl.mockImplementation(async ({ pluginId }: { pluginId: string }) => {
      if (pluginId === "broken") throw new Error("source unavailable");
      return { url: "https://healthy/song.mp3" };
    });

    await expect(resolveTrackSource(neteaseTrack)).resolves.toEqual({
      source: "https://healthy/song.mp3",
      fromCache: false,
      provider: "plugin",
      pluginId: "healthy",
    });
    expect(mocks.resolveUrl).toHaveBeenCalledTimes(2);
  });

  it("全部候选插件失败时返回插件取址失败而不是会员限制", async () => {
    mocks.plugins.push(readyPlugin("p1", "wy"), readyPlugin("p2", "wy"));
    mocks.netease.mockResolvedValueOnce({
      available: false,
      errorCode: ErrorCode.NETEASE_VIP_REQUIRED,
    });
    mocks.resolveUrl.mockRejectedValue(new Error("plugin rejected"));
    const onError = vi.fn();

    await expect(resolveTrackSource(neteaseTrack, { silent: true, onError })).resolves.toBeNull();
    expect(onError).toHaveBeenCalledExactlyOnceWith(ErrorCode.URL_RESOLVE_FAILED);
    expect(mocks.resolveUrl).toHaveBeenCalledTimes(2);
  });

  it("网易云无版权且没有声明 musicUrl 的插件时给出暂无音源错误", async () => {
    mocks.plugins.push({
      manifest: { id: "search-only" },
      enabled: true,
      status: { state: "ready", sources: { wy: { actions: ["musicSearch"] } } },
    });
    mocks.netease.mockResolvedValueOnce({
      available: false,
      errorCode: ErrorCode.NETEASE_UNAVAILABLE,
    });
    const onError = vi.fn();

    await expect(resolveTrackSource(neteaseTrack, { silent: true, onError })).resolves.toBeNull();
    expect(onError).toHaveBeenCalledExactlyOnceWith(ErrorCode.NETEASE_UNAVAILABLE);
    expect(mocks.resolveUrl).not.toHaveBeenCalled();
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
