import { beforeEach, describe, expect, it, vi } from "vitest";
import type { StreamingServerInput } from "@shared/types/streaming";

const mocks = vi.hoisted(() => ({
  getConfigValue: vi.fn<(key: string) => unknown>(() => true),
  getPrefs: vi.fn<() => Promise<{ values: Record<string, string> }>>(),
  setPref: vi.fn<(pref: { key: string; value: string }) => Promise<void>>(),
  resolveAdapter: vi.fn<(type: string) => unknown>(),
  ping: vi.fn<(config: unknown) => Promise<{ ok: boolean; version?: string }>>(),
  authenticate: vi.fn(),
}));

vi.mock("../core/settings-store", () => ({ getConfigValue: mocks.getConfigValue }));
vi.mock("../online", () => ({ createOnlineApisApi: vi.fn() }));
vi.mock("../plugins/store", () => ({
  storePlugin: { getPrefs: mocks.getPrefs, setPref: mocks.setPref },
  joinPath: (...parts: string[]) => parts.join("/"),
}));
vi.mock("./streaming/index", () => ({
  authenticateStreamingServer: mocks.authenticate,
  classifyStreamingError: () => "unknown",
  hydrateStreamingCovers: vi.fn(),
  parseStreamingCoverUrl: vi.fn(),
  requiresStreamingToken: () => false,
  resolveStreamingAdapter: mocks.resolveAdapter,
  resolveStreamingCover: vi.fn(),
  streamingErrorMessage: (error: unknown) =>
    error instanceof Error ? error.message : String(error),
}));
vi.mock("./streaming/jellyfin", () => ({ buildJellyfinPlaybackHeaders: vi.fn() }));
vi.mock("./streaming/pagination", () => ({ streamPages: vi.fn() }));

import { createLastfmApi, createStreamingApi } from "./streaming";

const DISABLED_ERROR = "流媒体已关闭，请在设置中启用";
const SERVER_ID = "server-1";
const server = {
  id: SERVER_ID,
  name: "测试媒体库",
  type: "subsonic",
  url: "https://music.test",
  username: "listener",
  password: "secret",
  revision: 0,
  mediaRevision: 0,
};
const input: StreamingServerInput = {
  name: server.name,
  type: "subsonic",
  url: server.url,
  username: server.username,
  password: server.password,
};

/** 让本地存储返回一台已保存的服务器 */
const seedStoredServer = () => {
  mocks.getPrefs.mockResolvedValue({
    values: {
      "streaming.servers": JSON.stringify({ servers: [server], activeServerId: SERVER_ID }),
    },
  });
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getConfigValue.mockReturnValue(true);
  mocks.getPrefs.mockResolvedValue({ values: {} });
  mocks.setPref.mockResolvedValue(undefined);
  mocks.ping.mockResolvedValue({ ok: true, version: "1.16.0" });
  mocks.resolveAdapter.mockReturnValue({ ping: mocks.ping });
});

describe("Android 流媒体总开关", () => {
  it("关闭时连通性测试、连接、同步与收藏请求都不读取配置或访问服务器", async () => {
    mocks.getConfigValue.mockReturnValue(false);
    const api = createStreamingApi();

    await expect(api.testConnection(input)).resolves.toEqual({
      ok: false,
      error: DISABLED_ERROR,
      code: "unknown",
    });
    await expect(api.connect(SERVER_ID)).resolves.toMatchObject({
      ok: false,
      error: DISABLED_ERROR,
    });
    await expect(api.sync(SERVER_ID, true)).resolves.toBe(false);
    await expect(api.getFavorite(SERVER_ID, "song-1")).rejects.toThrow(DISABLED_ERROR);

    expect(mocks.getConfigValue).toHaveBeenCalledWith("streaming.enabled");
    expect(mocks.getPrefs).not.toHaveBeenCalled();
    expect(mocks.resolveAdapter).not.toHaveBeenCalled();
    expect(mocks.ping).not.toHaveBeenCalled();
    expect(mocks.authenticate).not.toHaveBeenCalled();
  });

  it("总开关缺失时按未启用处理", async () => {
    mocks.getConfigValue.mockReturnValue(undefined);
    const api = createStreamingApi();
    await expect(api.testConnection(input)).resolves.toMatchObject({
      ok: false,
      error: DISABLED_ERROR,
    });
    expect(mocks.ping).not.toHaveBeenCalled();
  });

  it("开启时连通性测试与连接正常访问适配器并持久化连接时间", async () => {
    seedStoredServer();
    const api = createStreamingApi();

    await expect(api.testConnection(input)).resolves.toEqual({ ok: true, version: "1.16.0" });
    await expect(api.connect(SERVER_ID)).resolves.toMatchObject({
      ok: true,
      server: { id: SERVER_ID, type: "subsonic" },
    });

    expect(mocks.resolveAdapter).toHaveBeenCalledWith("subsonic");
    expect(mocks.ping).toHaveBeenCalledTimes(2);
    expect(mocks.setPref).toHaveBeenCalledOnce();
    const saved = JSON.parse(mocks.setPref.mock.calls[0][0].value) as {
      servers: { lastConnected?: number }[];
    };
    expect(saved.servers[0].lastConnected).toEqual(expect.any(Number));
  });
});

describe("Android Last.fm 适配器", () => {
  it("状态与连接如实失败，喜欢同步明确拒绝而不是假成功", async () => {
    const api = createLastfmApi();

    await expect(api.getStatus()).resolves.toEqual({ connected: false, username: "" });
    await expect(api.connect()).resolves.toEqual({ connected: false, reason: "error" });
    await expect(api.cancelConnect()).resolves.toBeUndefined();
    await expect(api.disconnect()).resolves.toBeUndefined();
    await expect(api.love("歌手", "歌曲", true)).rejects.toThrow("当前平台不支持 Last.fm");
    expect(mocks.getPrefs).not.toHaveBeenCalled();
    expect(mocks.ping).not.toHaveBeenCalled();
  });
});
