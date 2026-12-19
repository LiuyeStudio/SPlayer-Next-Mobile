import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Track } from "@shared/types/player";
import type { QualityLevel } from "@/utils/quality";
import { resolveDownloadSource } from "./source";

const mocks = vi.hoisted(() => ({
  online: vi.fn(),
  legacy: vi.fn(),
  netease: vi.fn(),
}));

vi.mock("@/services/audioSource", () => ({
  resolveByPlugin: mocks.legacy,
  resolvePluginOnlineUrl: mocks.online,
}));
vi.mock("@/apis/song/netease", () => ({
  resolveNeteaseDownloadUrl: mocks.netease,
}));

const track = (source: Track["source"]): Track => ({
  id: "current",
  title: "歌曲",
  artists: [],
  source,
  duration: 1000,
});

describe("下载源解析", () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it.each(["qqmusic", "kugou", "kuwo", "migu"] as const)(
    "%s 下载只经实时插件通道取址",
    async (source) => {
      const current = track(source);
      mocks.online.mockResolvedValue({
        ok: true,
        url: "https://plugin.example/song.flac",
        provider: "plugin",
        isTrial: false,
      });
      const level: QualityLevel = "lossless";

      await expect(resolveDownloadSource(current, level, false)).resolves.toEqual({
        url: "https://plugin.example/song.flac",
      });
      expect(mocks.online).toHaveBeenCalledExactlyOnceWith(current, source, level);
      expect(mocks.legacy).not.toHaveBeenCalled();
      expect(mocks.netease).not.toHaveBeenCalled();
    },
  );

  it("插件试听、失败或未提供时返回不可下载，不回退旧插件或官方", async () => {
    const current = track("qqmusic");
    mocks.online.mockResolvedValueOnce({
      ok: true,
      url: "https://plugin.example/trial.mp3",
      provider: "plugin",
      isTrial: true,
    });
    await expect(resolveDownloadSource(current, "hq", false)).resolves.toBeNull();

    mocks.online.mockResolvedValueOnce({
      ok: false,
      errorCode: "URL_RESOLVE_FAILED",
    });
    await expect(resolveDownloadSource(current, "hq", false)).resolves.toBeNull();
    expect(mocks.legacy).not.toHaveBeenCalled();
    expect(mocks.netease).not.toHaveBeenCalled();
  });

  it("网易云官方下载与旧插件兜底保持原通路", async () => {
    const current = track("netease");
    mocks.online.mockResolvedValue({
      ok: true,
      url: "https://plugin.example/netease.mp3",
      provider: "plugin",
      isTrial: false,
    });
    mocks.netease.mockResolvedValueOnce(null);
    mocks.legacy.mockResolvedValueOnce({
      ok: true,
      url: "https://plugin.example/netease-old.mp3",
      provider: "plugin",
      isTrial: false,
    });

    await expect(resolveDownloadSource(current, "hq", true)).resolves.toEqual({
      url: "https://plugin.example/netease-old.mp3",
    });
    expect(mocks.online).not.toHaveBeenCalled();
    expect(mocks.netease).toHaveBeenCalledWith(current, "hq", true);
    expect(mocks.legacy).toHaveBeenCalledWith(current, "hq");
  });
});
