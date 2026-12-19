import { afterEach, describe, expect, it, vi } from "vitest";
import type { Track } from "@shared/types/player";
import { fetchKugouSongDetail } from "./kugou";
import { fetchKuwoSongDetail } from "./kuwo";
import { fetchMiguSongDetail } from "./migu";
import { fetchQQMusicSongDetail } from "./qqmusic";

const mockApiCall = (call: ReturnType<typeof vi.fn>) => {
  const original = Object.getOwnPropertyDescriptor(window, "api");
  Object.assign(window, { api: { apis: { call } } });
  return () => {
    if (original) Object.defineProperty(window, "api", original);
    else Reflect.deleteProperty(window, "api");
  };
};

const ok = (data: unknown) => ({ status: 200, ok: true, data });

describe("在线平台歌曲详情展示适配", () => {
  let restoreApi: (() => void) | undefined;

  afterEach(() => {
    restoreApi?.();
    restoreApi = undefined;
  });

  it("QQ 官方详情补全专辑封面、年份与歌手头像", async () => {
    const call = vi.fn(async () =>
      ok({
        code: 200,
        song: {
          id: 123,
          mid: "qm-mid",
          name: "晴天",
          artist: "周杰伦",
          duration: 269_000,
          artists: [{ mid: "qm-artist", name: "周杰伦" }],
          album: "叶惠美",
          albumMid: "qm-album",
          year: 2003,
        },
      }),
    );
    restoreApi = mockApiCall(call);
    const result = await fetchQQMusicSongDetail("qm-mid");
    expect(call).toHaveBeenCalledExactlyOnceWith("qqmusic", "song_info", { mid: "qm-mid" });
    expect(result.patch?.album).toMatchObject({ id: "qm-album", name: "叶惠美", year: 2003 });
    expect(result.patch?.album?.cover).toContain("T002R300x300M000qm-album");
    expect(result.patch?.album?.coverOriginal).toContain("T002R800x800M000qm-album");
    expect(result.patch?.artists?.[0]?.avatar).toContain("T001R300x300M000qm-artist");
    expect(result.patch?.year).toBe(2003);
  });

  it("酷狗官方详情补全专辑封面并保留原图", async () => {
    const call = vi.fn(async () =>
      ok({
        code: 200,
        song: {
          id: "kg-id",
          hash: "kg-hash",
          name: "海阔天空",
          artist: "Beyond",
          album: "乐与怒",
          albumId: 123,
          albumCover: "https://img.kugou.com/cover-300.jpg",
          albumCoverOriginal: "https://img.kugou.com/cover-800.jpg",
          duration: 326_000,
          year: 1993,
        },
      }),
    );
    restoreApi = mockApiCall(call);
    const result = await fetchKugouSongDetail("kg-hash");
    expect(call).toHaveBeenCalledExactlyOnceWith("kugou", "song_detail", { hash: "kg-hash" });
    expect(result.patch?.album).toEqual({
      id: "123",
      name: "乐与怒",
      cover: "https://img.kugou.com/cover-300.jpg",
      coverOriginal: "https://img.kugou.com/cover-800.jpg",
      artist: undefined,
      year: 1993,
    });
    expect(result.patch?.year).toBe(1993);
  });

  it("酷我官方详情补全专辑、发行年份、语言与原站口碑分", async () => {
    const track: Track = {
      id: "118990",
      source: "kuwo",
      title: "发如雪",
      artists: [{ name: "周杰伦" }],
      album: { id: "14466", name: "十一月的萧邦" },
      duration: 299_000,
    };
    const raw = {
      rid: 118990,
      name: "发如雪",
      artist: "周杰伦",
      album: "十一月的萧邦",
      albumid: 14466,
      pic: "https://img3.kuwo.cn/star/albumcover/500/cover.jpg",
      releaseDate: "2005-11-01",
      score100: "75",
      lang: "普通话",
    };
    const call = vi.fn(async () => ok({ code: 200, data: raw, track }));
    restoreApi = mockApiCall(call);
    const result = await fetchKuwoSongDetail("118990");
    expect(call).toHaveBeenCalledExactlyOnceWith("kuwo", "song_detail", { rid: "118990" });
    expect(result.patch?.album).toMatchObject({
      id: "14466",
      name: "十一月的萧邦",
      cover: raw.pic,
      artist: "周杰伦",
      year: 2005,
    });
    expect(result.patch?.year).toBe(2005);
    expect(result.patch?.rating).toEqual({ score: 75, max: 100, source: "kuwo" });
    expect(result.patch?.facets).toEqual([{ key: "language", label: "语言", values: ["普通话"] }]);

    call.mockResolvedValueOnce(ok({ code: 200, data: { ...raw, score100: "120" }, track }));
    const invalid = await fetchKuwoSongDetail("118990");
    expect(invalid.patch?.rating).toBeUndefined();
    expect(invalid.patch?.facets).toHaveLength(1);
  });

  it("咪咕官方详情补全专辑封面与歌手头像，不伪造未返回字段", async () => {
    const call = vi.fn(async () =>
      ok({
        code: 200,
        data: [
          {
            songId: "1140735594",
            name: "起风了",
            album: "起风了",
            albumId: "1136519",
            img3: "/data/oss/resource/cover.jpg",
            singerList: [
              { id: "mg-artist", name: "买辣椒也用券", img: "/data/oss/resource/singer.jpg" },
            ],
          },
        ],
      }),
    );
    restoreApi = mockApiCall(call);
    const result = await fetchMiguSongDetail("1140735594");
    expect(call).toHaveBeenCalledExactlyOnceWith("migu", "song_detail", {
      songId: "1140735594",
    });
    expect(result.patch?.album).toMatchObject({
      id: "1136519",
      name: "起风了",
      cover: "https://d.musicapp.migu.cn/data/oss/resource/cover.jpg",
    });
    expect(result.patch?.artists?.[0]?.avatar).toBe(
      "https://d.musicapp.migu.cn/data/oss/resource/singer.jpg",
    );
    expect(result.patch?.cover).toBe("https://d.musicapp.migu.cn/data/oss/resource/cover.jpg");
    expect(result.patch?.rating).toBeUndefined();
    expect(result.patch?.year).toBeUndefined();

    call.mockResolvedValueOnce(
      ok({
        code: 200,
        data: [
          {
            songId: "cover-only",
            name: "无专辑歌曲",
            img3: "/data/oss/resource/cover-only.jpg",
          },
        ],
      }),
    );
    const coverOnly = await fetchMiguSongDetail("cover-only");
    expect(coverOnly.patch).toEqual({
      cover: "https://d.musicapp.migu.cn/data/oss/resource/cover-only.jpg",
    });

    call.mockResolvedValueOnce(ok({ code: 200, data: [] }));
    await expect(fetchMiguSongDetail("missing")).resolves.toEqual({ failed: true });
  });

  it("业务码失败或请求抛错时统一返回失败标记", async () => {
    const call = vi.fn(async () => ok({ code: 404 }));
    restoreApi = mockApiCall(call);
    await expect(
      Promise.all([
        fetchQQMusicSongDetail("qm-mid"),
        fetchKugouSongDetail("kg-hash"),
        fetchKuwoSongDetail("118990"),
        fetchMiguSongDetail("1140735594"),
      ]),
    ).resolves.toEqual([{ failed: true }, { failed: true }, { failed: true }, { failed: true }]);

    call.mockRejectedValue(new Error("网络不可用"));
    await expect(
      Promise.all([
        fetchQQMusicSongDetail("qm-mid"),
        fetchKugouSongDetail("kg-hash"),
        fetchKuwoSongDetail("118990"),
        fetchMiguSongDetail("1140735594"),
      ]),
    ).resolves.toEqual([{ failed: true }, { failed: true }, { failed: true }, { failed: true }]);
  });
});
