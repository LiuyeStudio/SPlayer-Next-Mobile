import { afterEach, describe, expect, it, vi } from "vitest";
import type { Track } from "@shared/types/player";
import { loadArtist } from "./artistLoader";
import { loadCollection } from "./collection";
import { useSongDisplayIndex } from "@/composables/useSongDisplay";

const mockApiCall = (call: ReturnType<typeof vi.fn>) => {
  const original = Object.getOwnPropertyDescriptor(window, "api");
  Object.assign(window, { api: { apis: { call } } });
  return () => {
    if (original) Object.defineProperty(window, "api", original);
    else Reflect.deleteProperty(window, "api");
  };
};

const ok = (data: unknown) => ({ status: 200, ok: true, data });

const kuwoSong: Track = {
  id: "118990",
  source: "kuwo",
  title: "发如雪",
  artists: [{ name: "周杰伦" }],
  album: {
    id: "14466",
    name: "十一月的萧邦",
    cover: "https://img3.kuwo.cn/star/albumcover/500/album.jpg",
  },
  duration: 299_000,
};

const miguSong = {
  songId: "mg-song-1",
  name: "起风了",
  album: "起风了",
  albumId: "mg-album-1",
  duration: 325,
  img3: "/data/oss/resource/migu-cover.jpg",
  singerList: [
    { id: "mg-artist-1", name: "买辣椒也用券", img: "/data/oss/resource/migu-singer.jpg" },
  ],
};

describe("酷我官方专辑、歌单与歌手", () => {
  let restoreApi: (() => void) | undefined;

  afterEach(() => {
    restoreApi?.();
    restoreApi = undefined;
  });

  it("按编码 ID 加载专辑并保留官方曲目", async () => {
    const raw = {
      album: "十一月的萧邦",
      albumid: 14466,
      artist: "周杰伦",
      pic: "https://img3.kuwo.cn/star/albumcover/500/album-large.jpg",
      releaseDate: "2005-11-01",
      total: "12",
      albuminfo: "官方专辑简介",
    };
    const call = vi.fn(async (_platform: string, name: string) => {
      if (name === "album_info") return ok({ code: 200, data: raw, tracks: [kuwoSong] });
      throw new Error(name);
    });
    restoreApi = mockApiCall(call);
    const onUpdate = vi.fn();
    await loadCollection("kuwo", "album", encodeURIComponent("14466"), {
      fallbackName: "备用专辑名",
      onUpdate,
    });
    expect(call).toHaveBeenCalledExactlyOnceWith("kuwo", "album_info", { albumId: "14466" });
    expect(onUpdate).toHaveBeenCalledOnce();
    expect(onUpdate.mock.calls[0][0]).toMatchObject({
      id: "14466",
      type: "album",
      source: "kuwo",
      title: "十一月的萧邦",
      cover: raw.pic,
      creator: "周杰伦",
      description: "官方专辑简介",
      trackCount: 12,
      tracks: [kuwoSong],
    });
  });

  it("加载歌单使用官方封面、简介、创建者与曲目数", async () => {
    const raw = {
      id: 3435299736,
      name: "周杰伦精选",
      img: "https://img3.kuwo.cn/star/userpl/500/list.jpg",
      userName: "杰迷",
      total: "47",
      info: "官方歌单简介",
    };
    const call = vi.fn(async (_platform: string, name: string) => {
      if (name === "playlist_info") return ok({ code: 200, data: raw, tracks: [kuwoSong] });
      throw new Error(name);
    });
    restoreApi = mockApiCall(call);
    const onUpdate = vi.fn();
    await loadCollection("kuwo", "playlist", encodeURIComponent("3435299736"), { onUpdate });
    expect(call).toHaveBeenCalledExactlyOnceWith("kuwo", "playlist_info", {
      pid: "3435299736",
    });
    expect(onUpdate.mock.calls[0][0]).toMatchObject({
      id: "3435299736",
      type: "playlist",
      source: "kuwo",
      title: "周杰伦精选",
      cover: raw.img,
      creator: "杰迷",
      description: "官方歌单简介",
      trackCount: 47,
      tracks: [kuwoSong],
    });

    const unsupported = vi.fn();
    await loadCollection("kuwo", "radio", "ignored", { onUpdate: unsupported });
    expect(unsupported).toHaveBeenCalledExactlyOnceWith(null);
    expect(call).toHaveBeenCalledOnce();
  });

  it("并发加载歌手资料、官方页歌曲与专辑并派发到歌手页", async () => {
    const album = {
      albumid: 14466,
      album: "十一月的萧邦",
      artist: "周杰伦",
      pic: "https://img3.kuwo.cn/star/albumcover/500/album.jpg",
      total: 12,
    };
    const raw = {
      id: 336,
      name: "周杰伦",
      pic: "https://img3.kuwo.cn/star/artist/120.jpg",
      pic300: "https://img3.kuwo.cn/star/artist/300.jpg",
      musicNum: 1705,
      albumNum: 45,
    };
    const call = vi.fn(async (_platform: string, name: string) => {
      if (name === "artist_info") return ok({ code: 200, data: raw });
      if (name === "artist_songs") {
        return ok({ code: 200, data: { total: 1705, list: [kuwoSong] }, tracks: [kuwoSong] });
      }
      if (name === "artist_albums") {
        return ok({ code: 200, data: { total: 45, albumList: [album] } });
      }
      throw new Error(name);
    });
    restoreApi = mockApiCall(call);
    const onUpdate = vi.fn();
    await loadArtist("kuwo", encodeURIComponent("336"), {
      fallbackName: "备用歌手名",
      onUpdate,
    });
    expect(call).toHaveBeenCalledTimes(3);
    expect(call).toHaveBeenCalledWith("kuwo", "artist_info", { artistId: "336" });
    expect(call).toHaveBeenCalledWith("kuwo", "artist_songs", { artistId: "336" });
    expect(call).toHaveBeenCalledWith("kuwo", "artist_albums", { artistId: "336" });
    expect(onUpdate).toHaveBeenCalledOnce();
    expect(onUpdate.mock.calls[0][0]).toEqual({
      id: "336",
      name: "周杰伦",
      avatar: raw.pic300,
      source: "kuwo",
      tracks: [kuwoSong],
      albums: [
        {
          id: "14466",
          title: "十一月的萧邦",
          cover: album.pic,
          subtitle: "周杰伦",
          trackCount: 12,
        },
      ],
      trackCount: 1705,
      albumCount: 45,
    });
  });
});

describe("咪咕官方专辑、歌单与歌手", () => {
  let restoreApi: (() => void) | undefined;

  afterEach(() => {
    restoreApi?.();
    restoreApi = undefined;
  });

  it("按编码 ID 加载专辑并消费 canonical raw songs", async () => {
    const body = {
      code: 200,
      id: "mg-album-1",
      name: "起风了",
      cover: "https://d.musicapp.migu.cn/data/oss/resource/album-300.jpg",
      coverOriginal: "https://d.musicapp.migu.cn/data/oss/resource/album-800.jpg",
      artist: "买辣椒也用券",
      publishTime: "2024-05-01",
      description: "官方专辑简介",
      total: 2,
      songs: [miguSong],
    };
    const call = vi.fn(async (_platform: string, name: string) => {
      if (name === "album_detail") return ok(body);
      throw new Error(name);
    });
    restoreApi = mockApiCall(call);
    const onUpdate = vi.fn();
    await loadCollection("migu", "album", encodeURIComponent("mg-album-1"), { onUpdate });
    expect(call).toHaveBeenCalledExactlyOnceWith("migu", "album_detail", {
      albumId: "mg-album-1",
    });
    expect(onUpdate).toHaveBeenCalledOnce();
    const collection = onUpdate.mock.calls[0][0];
    expect(collection).toMatchObject({
      id: "mg-album-1",
      type: "album",
      source: "migu",
      title: "起风了",
      cover: body.cover,
      creator: "买辣椒也用券",
      description: "官方专辑简介",
      trackCount: 2,
    });
    expect(collection.tracks).toHaveLength(1);
    expect(collection.tracks[0]).toMatchObject({
      id: "mg-song-1",
      source: "migu",
      title: "起风了",
      duration: 325_000,
      album: {
        id: "mg-album-1",
        name: "起风了",
        cover: "https://d.musicapp.migu.cn/data/oss/resource/migu-cover.jpg",
      },
    });
  });

  it("加载歌单以字符串 creator 作为创建者且不把缺失字段写成空文本", async () => {
    const body = {
      code: 200,
      id: "mg-playlist-1",
      name: "华语热歌",
      creator: "官方歌单君",
      creatorName: "别名不应覆盖 creator",
      cover: "https://d.musicapp.migu.cn/data/oss/resource/list.jpg",
      description: "官方歌单简介",
      total: 3,
      songs: [miguSong],
    };
    const call = vi.fn(async (_platform: string, name: string) => {
      if (name === "playlist_detail") return ok(body);
      throw new Error(name);
    });
    restoreApi = mockApiCall(call);
    const onUpdate = vi.fn();
    await loadCollection("migu", "playlist", encodeURIComponent("mg-playlist-1"), { onUpdate });
    expect(call).toHaveBeenCalledExactlyOnceWith("migu", "playlist_detail", {
      playlistId: "mg-playlist-1",
    });
    expect(onUpdate.mock.calls[0][0]).toMatchObject({
      id: "mg-playlist-1",
      type: "playlist",
      source: "migu",
      title: "华语热歌",
      cover: body.cover,
      creator: "官方歌单君",
      description: "官方歌单简介",
      trackCount: 3,
    });
    expect(onUpdate.mock.calls[0][0].tracks[0].source).toBe("migu");

    call.mockResolvedValueOnce(ok({ code: 200 }));
    const missing = vi.fn();
    await loadCollection("migu", "playlist", "fallback-playlist", {
      fallbackName: "保留的歌单名",
      onUpdate: missing,
    });
    expect(missing.mock.calls[0][0]).toEqual({
      id: "fallback-playlist",
      type: "playlist",
      source: "migu",
      title: "保留的歌单名",
      cover: undefined,
      description: undefined,
      creator: undefined,
      tracks: [],
      trackCount: 0,
    });
  });

  it("加载歌手资料、原始歌曲与 canonical 专辑摘要并派发到歌手页", async () => {
    const body = {
      code: 200,
      artist: {
        id: "mg-artist-1",
        name: "买辣椒也用券",
        avatar: "https://d.musicapp.migu.cn/data/oss/resource/singer-large.jpg",
        songCount: 42,
        albumCount: 7,
      },
      songs: [miguSong],
      albums: [
        {
          id: "mg-album-1",
          name: "起风了",
          cover: "https://d.musicapp.migu.cn/data/oss/resource/album-300.jpg",
          artist: "买辣椒也用券",
          publishTime: "2024-05-01",
        },
      ],
    };
    const call = vi.fn(async (_platform: string, name: string) => {
      if (name === "artist_detail") return ok(body);
      throw new Error(name);
    });
    restoreApi = mockApiCall(call);
    const onUpdate = vi.fn();
    await loadArtist("migu", encodeURIComponent("mg-artist-1"), {
      fallbackName: "备用歌手名",
      onUpdate,
    });
    expect(call).toHaveBeenCalledExactlyOnceWith("migu", "artist_detail", {
      artistId: "mg-artist-1",
    });
    expect(onUpdate).toHaveBeenCalledOnce();
    const profile = onUpdate.mock.calls[0][0];
    expect(profile).toMatchObject({
      id: "mg-artist-1",
      name: "买辣椒也用券",
      avatar: body.artist.avatar,
      source: "migu",
      trackCount: 42,
      albumCount: 7,
      albums: [
        {
          id: "mg-album-1",
          title: "起风了",
          cover: "https://d.musicapp.migu.cn/data/oss/resource/album-300.jpg",
          subtitle: "买辣椒也用券",
          trackCount: 0,
        },
      ],
    });
    expect(profile.tracks[0]).toMatchObject({
      id: "mg-song-1",
      source: "migu",
      title: "起风了",
    });
  });
});

describe("useSongDisplay 在线补全派发", () => {
  let restoreApi: (() => void) | undefined;

  afterEach(() => {
    restoreApi?.();
    restoreApi = undefined;
  });

  it("酷我、咪咕、QQ 与酷狗的歌曲展示均通过共享索引补全封面", async () => {
    const call = vi.fn(async (_platform: string, name: string): Promise<unknown> => {
      throw new Error(`未预期请求 ${name}`);
    });
    restoreApi = mockApiCall(call);
    const index = useSongDisplayIndex();

    const cases: Array<{
      track: Track;
      response: unknown;
      expectedArgs: [string, string, Record<string, string>];
      expectedCover: string;
    }> = [
      {
        track: { id: "index-qq-1", source: "qqmusic", title: "晴天", artists: [], duration: 0 },
        response: ok({
          code: 200,
          song: {
            id: 1,
            mid: "index-qq-1",
            name: "晴天",
            artist: "周杰伦",
            artists: [{ mid: "index-qq-artist", name: "周杰伦" }],
            album: "叶惠美",
            albumMid: "index-qq-album",
            year: 2003,
          },
        }),
        expectedArgs: ["qqmusic", "song_info", { mid: "index-qq-1" }],
        expectedCover: "https://y.gtimg.cn/music/photo_new/T002R300x300M000index-qq-album.jpg",
      },
      {
        track: { id: "index-kg-1", source: "kugou", title: "海阔天空", artists: [], duration: 0 },
        response: ok({
          code: 200,
          song: {
            id: "index-kg-1",
            hash: "index-kg-1",
            name: "海阔天空",
            artist: "Beyond",
            album: "乐与怒",
            albumId: 123,
            albumCover: "https://img.kugou.com/index-kg-cover.jpg",
          },
        }),
        expectedArgs: ["kugou", "song_detail", { hash: "index-kg-1" }],
        expectedCover: "https://img.kugou.com/index-kg-cover.jpg",
      },
      {
        track: { id: "index-kuwo-1", source: "kuwo", title: "发如雪", artists: [], duration: 0 },
        response: ok({
          code: 200,
          data: {
            rid: "index-kuwo-1",
            name: "发如雪",
            artist: "周杰伦",
            album: "十一月的萧邦",
            albumid: "index-kuwo-album",
            pic: "https://img3.kuwo.cn/index-kuwo-cover.jpg",
          },
          track: { id: "index-kuwo-1", source: "kuwo", title: "发如雪", artists: [], duration: 0 },
        }),
        expectedArgs: ["kuwo", "song_detail", { rid: "index-kuwo-1" }],
        expectedCover: "https://img3.kuwo.cn/index-kuwo-cover.jpg",
      },
      {
        track: { id: "index-mg-1", source: "migu", title: "起风了", artists: [], duration: 0 },
        response: ok({
          code: 200,
          data: [
            {
              songId: "index-mg-1",
              name: "起风了",
              album: "起风了",
              albumId: "index-mg-album",
              img3: "/data/oss/index-mg-cover.jpg",
              singerList: [{ id: "index-mg-artist", name: "买辣椒也用券" }],
            },
          ],
        }),
        expectedArgs: ["migu", "song_detail", { songId: "index-mg-1" }],
        expectedCover: "https://d.musicapp.migu.cn/data/oss/index-mg-cover.jpg",
      },
    ];

    for (const entry of cases) {
      call.mockResolvedValueOnce(entry.response);
      await index.ensure(entry.track);
      expect(call).toHaveBeenLastCalledWith(...entry.expectedArgs);
      expect(index.getDisplay(entry.track).cover).toBe(entry.expectedCover);
    }
    expect(call).toHaveBeenCalledTimes(cases.length);
  });
});
