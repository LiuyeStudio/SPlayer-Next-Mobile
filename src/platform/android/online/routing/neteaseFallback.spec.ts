import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Track } from "@shared/types/player";

const mocks = vi.hoisted(() => ({ songs: vi.fn() }));
vi.mock("@/apis/search", () => ({ searchSongs: mocks.songs }));
import { findNeteaseFallbackTrack } from "./neteaseFallback";

const source: Track = {
  id: "qq-id",
  title: "晴天 (Live)",
  source: "qqmusic",
  artists: [{ name: "周杰伦" }],
  duration: 269_000,
};
const candidate = (overrides: Partial<Track> = {}): Track => ({
  id: "ne-id",
  title: "晴天",
  source: "netease",
  artists: [{ name: "周杰伦" }],
  duration: 269_500,
  ...overrides,
});

beforeEach(() => {
  vi.clearAllMocks();
});

describe("网易云同名曲兜底匹配", () => {
  it("按标题、歌手与时长选择最接近的候选", async () => {
    mocks.songs.mockResolvedValueOnce({
      items: [
        candidate({ id: "far-duration", duration: 275_000 }),
        candidate({ id: "exact", duration: 268_500 }),
        candidate({ id: "wrong-artist", artists: [{ name: "其他歌手" }] }),
      ],
      total: 3,
      hasMore: false,
    });
    const matched = await findNeteaseFallbackTrack(source);
    expect(matched?.id).toBe("exact");
    expect(mocks.songs).toHaveBeenCalledExactlyOnceWith("netease", "晴天 (Live) 周杰伦", 0, 10);
  });

  it("拒绝缺少歌手、时长差过大或标题不同的候选", async () => {
    mocks.songs.mockResolvedValueOnce({
      items: [
        candidate({ id: "no-artist", artists: [] }),
        candidate({ id: "too-long", duration: 280_000 }),
        candidate({ id: "wrong-title", title: "雨天" }),
      ],
      total: 3,
      hasMore: false,
    });
    await expect(findNeteaseFallbackTrack(source)).resolves.toBeNull();
  });
});
