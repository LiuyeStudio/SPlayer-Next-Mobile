import { beforeEach, describe, expect, it, vi } from "vitest";
import { ACTION_TIMEOUTS } from "@shared/defaults/plugin-api";
import type { OnlineProviderDescriptor } from "@shared/types/online";
import type { PluginRuntime } from "@/platform/android/plugin-host/runtime";
import { callPluginPlatform, pluginApiFeatureFor } from "./provider";
import { pluginError } from "@/platform/android/plugin-host/errors";

const mocks = vi.hoisted(() => ({
  providers: vi.fn(),
  runtime: vi.fn(),
  callOn: vi.fn(),
}));

vi.mock("@/platform/android/plugin-host/onlineCapabilities", () => ({
  getDeclaredPluginOnlineProviders: mocks.providers,
}));
vi.mock("@/platform/android/plugin-host/registry", () => ({
  getPluginRuntime: mocks.runtime,
}));
vi.mock("@/platform/android/plugin-host/runtime", () => ({
  callOn: mocks.callOn,
}));

const provider = (
  pluginId: string,
  platform: OnlineProviderDescriptor["platform"],
  features: OnlineProviderDescriptor["features"],
): OnlineProviderDescriptor => ({
  id: `plugin:${pluginId}:${platform}`,
  kind: "plugin",
  platform,
  features,
});

const runtime = (
  onlineCapabilities: Array<{ platform: string; features: string[] }> | undefined,
  options: { enabled?: boolean; state?: string } = {},
): PluginRuntime =>
  ({
    enabled: options.enabled ?? true,
    status: {
      state: options.state ?? "ready",
      ...(onlineCapabilities === undefined ? {} : { onlineCapabilities }),
    },
  }) as PluginRuntime;

describe("插件通用在线接口派发", () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it("四家平台的接口映射均来自实际接口名，推荐、账号、榜单等子场景不透传", () => {
    expect(pluginApiFeatureFor("qqmusic", "song_url")).toBe("songUrl");
    expect(pluginApiFeatureFor("qqmusic", "song_list")).toBe("playlist");
    expect(pluginApiFeatureFor("qqmusic", "songDetail")).toBe("songDetail");
    expect(pluginApiFeatureFor("qqmusic", "lyrics")).toBe("lyrics");
    expect(pluginApiFeatureFor("kugou", "song_url_v1")).toBe("songUrl");
    expect(pluginApiFeatureFor("kugou", "songUrl")).toBe("songUrl");
    expect(pluginApiFeatureFor("kugou", "songDetail")).toBe("songDetail");
    expect(pluginApiFeatureFor("kugou", "lyrics")).toBe("lyrics");
    expect(pluginApiFeatureFor("kugou", "album_detail")).toBe("album");
    expect(pluginApiFeatureFor("kuwo", "comment_hot")).toBe("comments");
    expect(pluginApiFeatureFor("kuwo", "song_details")).toBe("songDetail");
    expect(pluginApiFeatureFor("migu", "singer_albums")).toBe("artist");
    expect(pluginApiFeatureFor("migu", "songUrl")).toBe("songUrl");
    expect(pluginApiFeatureFor("migu", "songDetail")).toBe("songDetail");
    expect(pluginApiFeatureFor("migu", "lyrics")).toBe("lyrics");
    for (const [platform, names] of [
      ["qqmusic", ["recommend", "leaderboard", "match", "user_detail", "user"]],
      ["kugou", ["recommend", "everyday_recommend", "personal_recommend", "user"]],
      ["kuwo", ["recommend", "bang_menu", "bang_songs", "user_likes"]],
      ["migu", ["recommend", "today_recommend", "heart_mode", "listen_freely"]],
    ] as const) {
      for (const name of names) expect(pluginApiFeatureFor(platform, name)).toBeUndefined();
    }
    expect(pluginApiFeatureFor("qqmusic", "toString")).toBeUndefined();
    expect(pluginApiFeatureFor("qqmusic", "constructor")).toBeUndefined();
    expect(ACTION_TIMEOUTS.musicOnlineApi).toBe(15_000);
  });

  it("仅调用已启用、就绪且实际声明对应能力的插件", async () => {
    mocks.providers.mockReturnValue([provider("online", "qqmusic", ["search"])]);
    const ready = runtime([{ platform: "qqmusic", features: ["search"] }]);
    mocks.runtime.mockReturnValue(ready);
    mocks.callOn.mockResolvedValue({
      ok: true,
      status: 200,
      body: { code: 200, data: [{ id: "song-1", name: "歌曲" }] },
      data: [{ id: "song-1", name: "歌曲" }],
    });

    await expect(
      callPluginPlatform("qqmusic", "search", { keyword: "歌曲", page: 1 }),
    ).resolves.toEqual({
      status: 200,
      body: { code: 200, data: [{ id: "song-1", name: "歌曲" }] },
    });
    expect(mocks.callOn).toHaveBeenCalledExactlyOnceWith(ready, "musicOnlineApi", {
      platform: "qqmusic",
      name: "search",
      params: { keyword: "歌曲", page: 1 },
    });
  });

  it("兼容插件 ok 信封，缺少 body 时使用 data，失败统一归一为响应", async () => {
    mocks.providers.mockReturnValue([provider("online", "migu", ["search"])]);
    mocks.runtime.mockReturnValue(runtime([{ platform: "migu", features: ["search"] }]));
    mocks.callOn.mockResolvedValueOnce({ ok: true, status: 200, data: { list: ["歌曲"] } });
    await expect(callPluginPlatform("migu", "search", { keyword: "歌曲" })).resolves.toEqual({
      status: 200,
      body: { list: ["歌曲"] },
    });

    mocks.callOn.mockResolvedValueOnce({ ok: false, status: 401, error: "登录已过期" });
    await expect(callPluginPlatform("migu", "search", { keyword: "歌曲" })).resolves.toEqual({
      status: 401,
      body: { code: 401, message: "咪咕音乐 插件 online 调用失败：登录已过期" },
    });

    mocks.callOn.mockResolvedValueOnce({
      ok: false,
      status: 400,
      error: "请求失败",
      body: { code: 400, message: "原始失败响应" },
    });
    await expect(callPluginPlatform("migu", "search")).resolves.toEqual({
      status: 400,
      body: { code: 400, message: "原始失败响应" },
    });
  });

  it("超时归一为 504，其他执行异常归一为 502", async () => {
    mocks.providers.mockReturnValue([provider("online", "kuwo", ["search"])]);
    mocks.runtime.mockReturnValue(runtime([{ platform: "kuwo", features: ["search"] }]));
    mocks.callOn.mockRejectedValueOnce(
      pluginError("PLUGIN_REQUEST_TIMEOUT", "plugin online request timeout"),
    );
    await expect(callPluginPlatform("kuwo", "search")).resolves.toMatchObject({ status: 504 });

    mocks.callOn.mockRejectedValueOnce(new Error("network down"));
    const failed = await callPluginPlatform("kuwo", "search");
    expect(failed.status).toBe(502);
    expect(failed.body).toMatchObject({ code: 502 });
  });

  it("未声明、已禁用、未就绪或声明快照过期的插件均不会被派发", async () => {
    const cases = [
      { providers: [], runtimes: [] },
      {
        providers: [provider("disabled", "kugou", ["search"])],
        runtimes: [runtime([{ platform: "kugou", features: ["search"] }], { enabled: false })],
      },
      {
        providers: [provider("loading", "kugou", ["search"])],
        runtimes: [runtime([{ platform: "kugou", features: ["search"] }], { state: "loading" })],
      },
      {
        providers: [provider("lyrics-only", "kugou", ["search"])],
        runtimes: [runtime([{ platform: "kugou", features: ["lyrics"] }])],
      },
      {
        providers: [provider("unconfirmed", "kugou", ["search"])],
        runtimes: [runtime(undefined)],
      },
    ];
    for (const item of cases) {
      mocks.providers.mockReturnValue(item.providers);
      mocks.runtime.mockReturnValueOnce(item.runtimes[0]);
      const result = await callPluginPlatform("kugou", "search", { keyword: "歌曲" });
      expect(result.status).toBe(404);
      expect(result.body).toMatchObject({ code: 404 });
    }
    expect(mocks.callOn).not.toHaveBeenCalled();
  });

  it("不支持的名字即使插件声明 recommend 能力也不会被派发", async () => {
    mocks.providers.mockReturnValue([provider("broad", "migu", ["search", "recommend"])]);
    mocks.runtime.mockReturnValue(
      runtime([{ platform: "migu", features: ["search", "recommend"] }]),
    );
    const result = await callPluginPlatform("migu", "recommend", { scene: "daily" });
    expect(result.status).toBe(404);
    expect(result.body).toMatchObject({ message: "咪咕音乐 的 recommend 接口未开放给插件通道" });
    expect(mocks.callOn).not.toHaveBeenCalled();
  });

  it("前一个提供方异常时按声明顺序继续，全部失败或无有效响应时归一为错误", async () => {
    mocks.providers.mockReturnValue([
      provider("broken", "kuwo", ["search"]),
      provider("healthy", "kuwo", ["search"]),
    ]);
    const first = runtime([{ platform: "kuwo", features: ["search"] }]);
    const second = runtime([{ platform: "kuwo", features: ["search"] }]);
    mocks.runtime.mockReturnValueOnce(first).mockReturnValueOnce(second);
    mocks.callOn
      .mockRejectedValueOnce(new Error("network down"))
      .mockResolvedValueOnce({ status: 200, body: { data: [] } });

    await expect(callPluginPlatform("kuwo", "search")).resolves.toEqual({
      status: 200,
      body: { data: [] },
    });
    expect(mocks.callOn).toHaveBeenNthCalledWith(1, first, "musicOnlineApi", {
      platform: "kuwo",
      name: "search",
      params: {},
    });
    expect(mocks.callOn).toHaveBeenNthCalledWith(2, second, "musicOnlineApi", {
      platform: "kuwo",
      name: "search",
      params: {},
    });

    mocks.providers.mockReturnValue([provider("invalid", "kuwo", ["search"])]);
    mocks.runtime.mockReturnValue(second);
    mocks.callOn.mockReset().mockResolvedValue({ status: 200 });
    const invalid = await callPluginPlatform("kuwo", "search");
    expect(invalid).toEqual({
      status: 502,
      body: { code: 502, message: "酷我音乐 插件 invalid 返回了无效的接口响应" },
    });
  });

  it("普通能力的插件响应会移除危险地址并升级公网 HTTP 地址", async () => {
    mocks.providers.mockReturnValue([provider("online", "qqmusic", ["search"])]);
    mocks.runtime.mockReturnValue(runtime([{ platform: "qqmusic", features: ["search"] }]));
    mocks.callOn.mockResolvedValue({
      status: 200,
      body: {
        code: 200,
        data: {
          cover: "http://cdn.example.com/cover.jpg",
          avatar: "javascript:alert(1)",
          url: "file:///data/secret",
          page: "https://example.com/song?id=1",
        },
      },
    });

    await expect(callPluginPlatform("qqmusic", "search")).resolves.toEqual({
      status: 200,
      body: {
        code: 200,
        data: {
          cover: "https://cdn.example.com/cover.jpg",
          page: "https://example.com/song?id=1",
        },
      },
    });
  });

  it("取址拒绝 HTTP 与非公网地址，并继续尝试下一个提供方", async () => {
    mocks.providers.mockReturnValue([
      provider("unsafe", "qqmusic", ["songUrl"]),
      provider("safe", "qqmusic", ["songUrl"]),
    ]);
    const unsafe = runtime([{ platform: "qqmusic", features: ["songUrl"] }]);
    const safe = runtime([{ platform: "qqmusic", features: ["songUrl"] }]);
    mocks.runtime.mockReturnValueOnce(unsafe).mockReturnValueOnce(safe);
    mocks.callOn
      .mockResolvedValueOnce({
        status: 200,
        body: {
          code: 200,
          data: [{ url: "http://cdn.example.com/a.mp3", backup_url: "https://10.0.0.1/b.mp3" }],
        },
      })
      .mockResolvedValueOnce({
        status: 200,
        body: { code: 200, data: [{ url: "https://cdn.example.com/a.mp3" }] },
      });

    await expect(callPluginPlatform("qqmusic", "song_url")).resolves.toEqual({
      status: 200,
      body: { code: 200, data: [{ url: "https://cdn.example.com/a.mp3" }] },
    });

    mocks.providers.mockReturnValue([provider("unsafe", "qqmusic", ["songUrl"])]);
    mocks.runtime.mockReturnValue(unsafe);
    mocks.callOn.mockReset().mockResolvedValue({
      status: 200,
      body: {
        code: 200,
        data: [{ url: "http://cdn.example.com/a.mp3", backup_url: "https://127.0.0.1/b.mp3" }],
      },
    });
    await expect(callPluginPlatform("qqmusic", "songUrl")).resolves.toEqual({
      status: 502,
      body: {
        code: 502,
        message: "QQ 音乐 插件 unsafe 未返回安全的 HTTPS 播放地址",
      },
    });
  });
});
