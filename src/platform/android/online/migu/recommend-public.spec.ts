import { beforeEach, describe, expect, it, vi } from "vitest";

const http = vi.hoisted(() => ({
  request: vi.fn(),
  getPlatformCookies: vi.fn(),
  setCookies: vi.fn(),
}));

vi.mock("../../plugins/http", () => ({ httpPlugin: http }));

import { callMigu } from "./api";

/** 构造成功的业务响应 */
const ok = (data: unknown) => ({
  status: 200,
  headers: {},
  body: JSON.stringify({ code: "000000", info: "操作成功", data }),
});

/** 官方推荐歌曲的最小完整播放字段 */
const rawSong = {
  songId: "1140735594",
  contentId: "600929000000657599",
  copyrightId: "69025900033",
  songName: "东风破",
  duration: 218,
  singerList: [{ id: "112", name: "周杰伦" }],
  albumId: "1140735111",
  album: "测试专辑",
  img1: "/images/a.jpg",
  img2: "/images/b.jpg",
  img3: "/images/c.jpg",
};

describe("咪咕匿名公开推荐入口", () => {
  beforeEach(() => {
    http.request.mockReset();
    http.getPlatformCookies.mockReset();
  });

  it("daily 使用公开今日推荐路径并返回原曲与统一 Track", async () => {
    http.request.mockResolvedValue(ok({ isRecommend: "1", songItemList: [rawSong] }));
    const result = await callMigu("recommend", { scene: "today", size: 10 });
    expect(http.getPlatformCookies).not.toHaveBeenCalled();
    expect(http.request.mock.calls[0][0].url).toBe(
      "https://app.c.nf.migu.cn/pc/resource-dataloader/recommend-song/v1.0?scene=TODAY_RECOMMEND&action=1&size=10",
    );
    expect(result.body).toMatchObject({
      code: 200,
      scene: "daily",
      songs: [rawSong],
      tracks: [
        {
          id: rawSong.songId,
          source: "migu",
          title: rawSong.songName,
          duration: 218000,
          artists: [{ id: "112", name: "周杰伦" }],
        },
      ],
    });
  });

  it("personalFm 固定公开路径，拒绝 size 并保留匿名限制", async () => {
    const rejected = await callMigu("recommend", { scene: "personalFm", size: 20 });
    expect(rejected).toMatchObject({ status: 400, body: { code: 400 } });
    expect(http.request).not.toHaveBeenCalled();
    http.request.mockResolvedValue(ok({ isRecommend: "1", songItemList: [rawSong] }));
    const result = await callMigu("recommend", { scene: "fm" });
    expect(http.request.mock.calls[0][0].url).toBe(
      "https://app.c.nf.migu.cn/pc/resource-dataloader/recommend-song/v1.0?scene=PRIVATE_FM&algorithm=v1&action=1",
    );
    expect(result.body).toMatchObject({ code: 200, scene: "personalFm" });
  });

  it("heart 需要公开种子 songId，空种子拒绝且请求被编码", async () => {
    await expect(callMigu("recommend", { scene: "heart" })).resolves.toMatchObject({
      status: 400,
    });
    expect(http.request).not.toHaveBeenCalled();
    http.request.mockResolvedValue(ok([rawSong]));
    const result = await callMigu("recommend", { scene: "heartMode", seedSongId: "12&x=1" });
    expect(http.request.mock.calls[0][0].url).toBe(
      "https://app.c.nf.migu.cn/MIGUM3.0/resource-dataloader/recommend-song-listen/v1.0?songId=12%26x%3D1",
    );
    expect(result.body).toMatchObject({ code: 200, scene: "heart", songs: [rawSong] });
  });

  it("home 将推荐理由并入歌单 canonical 摘要", async () => {
    http.request.mockResolvedValue(
      ok({
        playLists: [
          {
            recReason: "为你推荐",
            simpleMusicListItem: {
              musicListId: "213981990",
              title: "复古留声机",
              summary: "简介",
              imgItem: { img: "/images/cover.jpg" },
              ownerName: "长长",
              ownerId: "9",
              musicNum: 15,
              opNumItem: { playNum: 1718141 },
            },
          },
        ],
      }),
    );
    const result = await callMigu("recommend", { scene: "home" });
    expect(http.request.mock.calls[0][0].url).toBe(
      "https://app.c.nf.migu.cn/MIGUM3.0/resource-dataloader/recommend-playlist/v1.0?scene=recommend_playlist",
    );
    expect(result.body).toMatchObject({
      code: 200,
      scene: "home",
      playlists: [
        {
          id: "213981990",
          name: "复古留声机",
          creator: "长长",
          recReason: "为你推荐",
          cover: "https://d.musicapp.migu.cn/images/cover.jpg",
          total: 15,
        },
      ],
    });
  });

  it("未知或有账号语义的旧场景不冒充匿名支持", async () => {
    await expect(callMigu("recommend", { scene: "listen_freely" })).resolves.toMatchObject({
      status: 501,
      body: { code: 501 },
    });
    expect(http.request).not.toHaveBeenCalled();
  });
});
