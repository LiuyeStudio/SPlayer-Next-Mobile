import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  request: vi.fn(),
  resolve: vi.fn(),
  exists: vi.fn(),
  removePath: vi.fn(),
}));

vi.mock("@capacitor/core", () => ({
  Capacitor: { convertFileSrc: (path: string) => `file://${path}` },
}));

vi.mock("../adapters/streaming", () => ({
  resolveStreamingPlaybackSource: state.resolve,
}));

vi.mock("../plugins/http", () => ({
  httpPlugin: { request: state.request },
}));

vi.mock("../plugins/store", () => ({
  storePlugin: { exists: state.exists },
}));

vi.mock("./json-file", () => ({
  removePath: state.removePath,
}));

vi.mock("./paths", () => ({
  cachePath: async (...segments: string[]) => `/cache/${segments.join("/")}`,
}));

import { songCache } from "./song-cache";

const deferred = <T>() => {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};

describe("Android 歌曲缓存并发与取消", () => {
  beforeEach(() => {
    localStorage.clear();
    state.request.mockReset();
    state.resolve.mockReset();
    state.exists.mockReset().mockResolvedValue({ exists: true });
    state.removePath.mockReset().mockResolvedValue(undefined);
  });

  it("同一 cacheKey 并发拉取共享一个请求，完成后复用缓存索引", async () => {
    const gate = deferred<{ savedPath: string }>();
    state.request.mockReturnValueOnce(gate.promise);

    const first = songCache.fetch("key-a", "local", "https://example.com/a.mp3");
    const second = songCache.fetch("key-a", "local", "https://example.com/a.mp3");
    await vi.waitFor(() => expect(state.request).toHaveBeenCalledTimes(1));
    expect(state.request).toHaveBeenCalledWith(
      expect.objectContaining({
        url: "https://example.com/a.mp3",
        saveTo: expect.objectContaining({ suffix: ".mp3" }),
      }),
    );

    gate.resolve({ savedPath: "/cache/songs/a.mp3" });
    await expect(Promise.all([first, second])).resolves.toEqual([
      "file:///cache/songs/a.mp3",
      "file:///cache/songs/a.mp3",
    ]);
    expect(state.removePath).not.toHaveBeenCalled();
    expect(JSON.parse(localStorage.getItem("splayer:song-cache")!)).toMatchObject({
      "key-a": { path: "/cache/songs/a.mp3" },
    });

    await expect(songCache.fetch("key-a", "local", "https://example.com/a.mp3")).resolves.toBe(
      "file:///cache/songs/a.mp3",
    );
    expect(state.request).toHaveBeenCalledTimes(1);
  });

  it("取消后重启同名下载时旧任务只清理自身文件且不删除新请求", async () => {
    const firstGate = deferred<{ savedPath: string }>();
    const secondGate = deferred<{ savedPath: string }>();
    state.request.mockReturnValueOnce(firstGate.promise).mockReturnValueOnce(secondGate.promise);

    const first = songCache.fetch("key-b", "local", "https://example.com/b.mp3");
    await vi.waitFor(() => expect(state.request).toHaveBeenCalledTimes(1));
    const firstFilename = (state.request.mock.calls[0][0] as { saveTo: { filename: string } })
      .saveTo.filename;

    await songCache.cancel("key-b");
    const second = songCache.fetch("key-b", "local", "https://example.com/b.mp3");
    await vi.waitFor(() => expect(state.request).toHaveBeenCalledTimes(2));
    const secondFilename = (state.request.mock.calls[1][0] as { saveTo: { filename: string } })
      .saveTo.filename;
    expect(secondFilename).not.toBe(firstFilename);

    firstGate.resolve({ savedPath: "/cache/songs/b-old.mp3" });
    await expect(first).resolves.toBeNull();
    expect(state.removePath).toHaveBeenCalledTimes(1);
    expect(state.removePath).toHaveBeenCalledWith("/cache/songs/b-old.mp3");

    const third = songCache.fetch("key-b", "local", "https://example.com/b.mp3");
    await Promise.resolve();
    expect(state.request).toHaveBeenCalledTimes(2);

    secondGate.resolve({ savedPath: "/cache/songs/b-new.mp3" });
    await expect(Promise.all([second, third])).resolves.toEqual([
      "file:///cache/songs/b-new.mp3",
      "file:///cache/songs/b-new.mp3",
    ]);
    expect(JSON.parse(localStorage.getItem("splayer:song-cache")!)).toMatchObject({
      "key-b": { path: "/cache/songs/b-new.mp3" },
    });
    expect(state.removePath).toHaveBeenCalledTimes(1);
  });

  it("流媒体地址解析期间取消后不再发起下载", async () => {
    const resolveGate = deferred<{ url: string; headers: Record<string, string> }>();
    state.resolve.mockReturnValueOnce(resolveGate.promise);

    const pending = songCache.fetch("key-c", "streaming", "streaming://server/song");
    await vi.waitFor(() => expect(state.resolve).toHaveBeenCalledTimes(1));
    await songCache.cancel("key-c");
    resolveGate.resolve({ url: "https://example.com/c.mp3", headers: { Authorization: "token" } });

    await expect(pending).resolves.toBeNull();
    expect(state.request).not.toHaveBeenCalled();
    expect(state.removePath).not.toHaveBeenCalled();
  });

  it("取消只影响指定 cacheKey 的请求", async () => {
    const gateA = deferred<{ savedPath: string }>();
    const gateB = deferred<{ savedPath: string }>();
    state.request.mockImplementation((options: { url: string }) =>
      options.url.endsWith("a.mp3") ? gateA.promise : gateB.promise,
    );

    const first = songCache.fetch("key-a2", "local", "https://example.com/a.mp3");
    const second = songCache.fetch("key-b2", "local", "https://example.com/b.mp3");
    await vi.waitFor(() => expect(state.request).toHaveBeenCalledTimes(2));

    await songCache.cancel("key-a2");
    gateB.resolve({ savedPath: "/cache/songs/b2.mp3" });
    await expect(second).resolves.toBe("file:///cache/songs/b2.mp3");

    gateA.resolve({ savedPath: "/cache/songs/a2.mp3" });
    await expect(first).resolves.toBeNull();
    expect(state.removePath).toHaveBeenCalledTimes(1);
    expect(state.removePath).toHaveBeenCalledWith("/cache/songs/a2.mp3");
  });
});
