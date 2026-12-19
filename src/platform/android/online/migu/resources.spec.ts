import { beforeEach, describe, expect, it, vi } from "vitest";

const http = vi.hoisted(() => ({
  request: vi.fn(),
  getPlatformCookies: vi.fn(),
  setCookies: vi.fn(),
}));

vi.mock("../../plugins/http", () => ({ httpPlugin: http }));

import { callMigu } from "./api";

/** 构造成功的 HTTP 响应 */
const ok = (data: unknown) => ({
  status: 200,
  headers: {},
  body: JSON.stringify({ code: "000000", info: "操作成功", data }),
});

/** 任意接口都能成功返回 */
const respond = (data: unknown) => http.request.mockResolvedValue(ok(data));

/** 官方歌曲的稳定公共字段 */
const song = {
  songId: "1140735594",
  contentId: "600929000000657599",
  songName: "东风破",
  duration: 218,
  singerList: [{ id: "112", name: "周杰伦" }],
  img1: "/images/a.jpg",
  img2: "/images/b.jpg",
  img3: "/images/c.jpg",
};

describe("咪咕专辑与歌手公开资源", () => {
  beforeEach(() => {
    http.request.mockReset();
  });

  it("album 并发读取元数据与歌曲并归一化封面、歌手和总数", async () => {
    http.request.mockImplementation(async ({ url }: { url: string }) =>
      ok(
        url.includes("/resource/album/v2.0")
          ? {
              albumId: "1140735111",
              title: "测试专辑",
              imgItems: [{ img: "/images/thumb.jpg" }, { img: "https://img.example/original.jpg" }],
              singer: "周杰伦",
              singerId: "112",
              summary: "专辑简介",
              publishTime: "2024-07-28",
              totalCount: "1",
            }
          : { songList: [song], totalCount: "1", hasNext: false },
      ),
    );

    const result = await callMigu("album_detail", { id: "1140735111" });

    expect(result).toMatchObject({
      status: 200,
      body: {
        code: 200,
        id: "1140735111",
        name: "测试专辑",
        cover: "https://d.musicapp.migu.cn/images/thumb.jpg",
        coverOriginal: "https://img.example/original.jpg",
        artist: "周杰伦",
        artistId: "112",
        description: "专辑简介",
        total: 1,
        songs: [song],
        hasMore: false,
      },
    });
    expect(http.request.mock.calls.map(([request]) => request.url)).toEqual(
      expect.arrayContaining([
        "https://app.c.nf.migu.cn/resource/album/v2.0?albumId=1140735111",
        "https://app.c.nf.migu.cn/MIGUM3.0/resource/album/song/v2.0?albumId=1140735111&pageNo=1",
      ]),
    );
  });

  it("artist 从页面区块提取资料、歌曲、数字与实体专辑", async () => {
    http.request.mockImplementation(async ({ url }: { url: string }) => {
      if (url.includes("/singer/info/v1.1")) {
        return ok({
          contents: [
            {
              view: "ZJ-SingerDetail-Scroll",
              contents: [
                {
                  view: "ZJ-SingerDetail-Item",
                  action: "mgmusic://singer-detail-self-revealing-wall?id=112",
                  txt: "周杰伦",
                  img: "/images/bg.jpg",
                  img2: "/images/avatar.jpg",
                  img3: "/images/original.jpg",
                },
              ],
            },
            {
              view: "ZJ-Tab-Scroll",
              contents: [
                { view: "ZJ-Tab-Item", action: "song", txt2: "407" },
                { view: "ZJ-Tab-Item", action: "mv", txt2: "2434" },
                { view: "ZJ-Tab-Item", action: "album", txt2: "41" },
              ],
            },
          ],
        });
      }
      if (url.includes("/singer/song/v1.0")) {
        return ok({
          contents: [
            {
              view: "ZJ-Singer-Song-Scroll",
              contents: [{ view: "ZJ-Singer-Song-Item", songItem: song }],
            },
          ],
        });
      }
      return ok({
        contents: [
          {
            view: "ZJ-Album-Item",
            resId: "4",
            resType: "1",
            txt: "数字专辑",
            img: "/images/album.jpg",
            txt2: "周杰伦",
            txt3: "2024",
          },
          {
            view: "ZJ-Album-Item",
            resId: "5",
            resType: "0",
            txt: "实体专辑",
            img: "/images/album2.jpg",
            txt2: "周杰伦",
            txt3: "2023",
          },
        ],
      });
    });

    const result = await callMigu("singer", { singerId: "112" });

    expect(result.body).toMatchObject({
      code: 200,
      artist: {
        id: "112",
        name: "周杰伦",
        avatar: "https://d.musicapp.migu.cn/images/avatar.jpg",
        coverOriginal: "https://d.musicapp.migu.cn/images/original.jpg",
        songCount: 407,
        videoCount: 2434,
        albumCount: 41,
      },
      songs: [song],
      albums: [
        { id: "4", type: "digital", name: "数字专辑" },
        { id: "5", type: "normal", name: "实体专辑" },
      ],
    });
    expect(http.request.mock.calls.map(([request]) => request.url)).toEqual(
      expect.arrayContaining([
        "https://app.u.nf.migu.cn/pc/bmw/singer/info/v1.1?singerId=112",
        "https://app.u.nf.migu.cn/pc/bmw/singer/song/v1.0?pageNo=1&singerId=112&type=1",
        "https://app.u.nf.migu.cn/pc/bmw/singer/album/v1.0?pageNo=1&singerId=112",
      ]),
    );
  });

  it("artist_songs 返回权威总量与翻页状态", async () => {
    http.request.mockImplementation(async ({ url }: { url: string }) =>
      ok(
        url.includes("/singer/info/v1.1")
          ? { contents: [{ view: "ZJ-Tab-Item", action: "song", txt2: "407" }] }
          : { contents: [{ view: "ZJ-Singer-Song-Item", songItem: song }] },
      ),
    );
    const result = await callMigu("artist_songs", { artistId: "112" });
    expect(result.body).toMatchObject({
      code: 200,
      id: "112",
      total: 407,
      songs: [song],
      hasMore: true,
    });
  });
});

describe("咪咕歌单公开资源", () => {
  beforeEach(() => {
    http.request.mockReset();
  });

  it("playlist_detail 同时归一化站点字段、标签和分页歌曲", async () => {
    http.request.mockImplementation(async ({ url }: { url: string }) =>
      ok(
        url.includes("/resource/playlist/v2.0")
          ? {
              musicListId: "213981990",
              title: "复古留声机",
              summary: "百种浪漫",
              imgItem: { img: "/images/cover.jpg" },
              originalImgUrl: "https://img.example/original.jpg",
              ownerId: "9",
              ownerName: "长长",
              ownerPic: "/images/owner.jpg",
              musicNum: 15,
              opNumItem: { playNum: 1718141, commentNum: 163, shareNum: 2047 },
              publishTime: "20250922180027",
              tags: [{ tagId: "1", tagName: "复古" }],
            }
          : { totalCount: "2", songList: [song, { ...song, songId: "2" }] },
      ),
    );

    const result = await callMigu("playlist", { id: "213981990" });

    expect(result.body).toMatchObject({
      code: 200,
      id: "213981990",
      name: "复古留声机",
      creator: "长长",
      creatorName: "长长",
      creatorId: "9",
      creatorCover: "https://d.musicapp.migu.cn/images/owner.jpg",
      cover: "https://d.musicapp.migu.cn/images/cover.jpg",
      coverOriginal: "https://img.example/original.jpg",
      total: 15,
      playCount: 1718141,
      commentCount: 163,
      shareCount: 2047,
      tags: [{ id: "1", name: "复古" }],
      hasMore: true,
    });
    expect((result.body.songs as unknown[]).length).toBe(2);
    expect(http.request.mock.calls.map(([request]) => request.url)).toContain(
      "https://app.c.nf.migu.cn/MIGUM3.0/resource/playlist/song/v2.0?playlistId=213981990&pageNo=1&pageSize=50",
    );
  });

  it("playlist_songs 可单独翻页并拒绝缺少歌单 id", async () => {
    await expect(callMigu("playlist_songs", {})).resolves.toMatchObject({
      status: 400,
      body: { code: 400 },
    });
    respond({ totalCount: "80", songList: [song] });
    const result = await callMigu("playlist_songs", {
      playlistId: "213981990",
      pageNo: 2,
      pageSize: 1,
    });
    expect(result.body).toMatchObject({ id: "213981990", total: 80, hasMore: true });
    expect(http.request.mock.calls.at(-1)?.[0].url).toContain("pageNo=2&pageSize=1");
  });
});

describe("咪咕评论与封面公开资源", () => {
  beforeEach(() => {
    http.request.mockReset();
  });

  it("comment 映射作者与互动计数并保留原始对象", async () => {
    const raw = {
      commentId: "7",
      commentInfo: "好听",
      commentTime: "2026-12-19",
      user: { userId: "3", nickName: "听众", bigIcon: "https://img.example/u.jpg" },
      opNumItem: { thumbNum: "12" },
      replyTotalCount: "2",
    };
    respond({ commentNums: "48", comments: [raw] });
    const result = await callMigu("comment", {
      resourceId: "600929000000657599",
      page: 2,
      pageSize: 10,
    });
    expect(result.body).toMatchObject({
      code: 200,
      total: 48,
      hasMore: true,
      comments: [
        {
          id: "7",
          content: "好听",
          userId: "3",
          nickName: "听众",
          likedCount: 12,
          replyCount: 2,
          raw,
        },
      ],
    });
    expect(http.request.mock.calls[0][0].url).toBe(
      "https://u.musicapp.migu.cn/MIGUM3.0/user/comment/stack/v1.0?resourceId=600929000000657599&resourceType=2&pageSize=10&hotCommentStart=10&platformType=1&commentId=0&queryType=1",
    );
  });

  it("comment 缺少目标时拒绝且不请求，songId 则先解析 contentId", async () => {
    await expect(callMigu("comments", {})).resolves.toMatchObject({ status: 400 });
    expect(http.request).not.toHaveBeenCalled();
    http.request
      .mockResolvedValueOnce(ok([song]))
      .mockResolvedValueOnce(ok({ commentNums: "0", comments: [] }));
    const result = await callMigu("comments", { songId: song.songId });
    expect(result.body).toMatchObject({ code: 200, comments: [], total: 0, hasMore: false });
    expect(http.request.mock.calls[1][0].url).toContain(`resourceId=${song.contentId}`);
  });

  it("cover 按类型读取官方元数据且缺参明确拒绝", async () => {
    await expect(callMigu("cover", {})).resolves.toMatchObject({
      status: 400,
      body: { code: 400 },
    });
    respond({
      albumId: "1",
      title: "专辑",
      imgItems: [{ img: "/a.jpg" }, { img: "https://img.example/b.jpg" }],
    });
    const result = await callMigu("cover", { albumId: "1" });
    expect(result.body).toMatchObject({
      code: 200,
      type: "album",
      id: "1",
      cover: "https://d.musicapp.migu.cn/a.jpg",
      coverOriginal: "https://img.example/b.jpg",
      images: ["https://d.musicapp.migu.cn/a.jpg", "https://img.example/b.jpg"],
    });
    await expect(callMigu("cover", { id: "1" })).resolves.toMatchObject({ status: 400 });
  });
});
