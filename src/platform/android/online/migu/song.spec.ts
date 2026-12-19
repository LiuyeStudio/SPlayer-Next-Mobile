import { beforeEach, describe, expect, it, vi } from "vitest";

const http = vi.hoisted(() => ({
  request: vi.fn(),
  getPlatformCookies: vi.fn(),
  setCookies: vi.fn(),
}));

vi.mock("../../plugins/http", () => ({ httpPlugin: http }));

import { callMigu } from "./api";
import { PlatformRequestError } from "../http";
import { mgLyric } from "./endpoints/lyric";
import { mgSongUrl } from "./endpoints/songUrl";

/** 构造原生 HTTP 结果 */
const response = (
  body: string,
  finalUrl = "https://app.c.nf.migu.cn/test",
  status = 200,
  headers: Record<string, string> = { "content-type": "application/json" },
) => ({ status, headers, body, finalUrl, savedPath: null });

/** 官方歌曲详情的精简原始结构 */
const rawSong = {
  songId: "1140735594",
  contentId: "600929000000657599",
  copyrightId: "69025900033",
  songName: "东风破（乐来乐快乐 第8期）",
  duration: 218,
  lrcUrl: "https://d.musicapp.migu.cn/data/oss/resource/lrc",
  mrcUrl: "https://d.musicapp.migu.cn/data/oss/resource/mrc",
};

describe("咪咕公开歌曲资源接口", () => {
  beforeEach(() => {
    http.request.mockReset();
  });

  it("song_detail 直接查询 songId 并保留原始字段", async () => {
    http.request.mockResolvedValue(
      response(JSON.stringify({ code: "000000", info: "操作成功", data: [rawSong] })),
    );

    const result = await callMigu("song_detail", { songId: rawSong.songId });

    expect(result.body).toEqual({ code: 200, data: [rawSong] });
    expect(http.request).toHaveBeenCalledOnce();
    const request = http.request.mock.calls[0][0];
    expect(request.url).toContain("/MIGUM3.0/resource/song/by-songids/v2.0?songId=1140735594");
  });

  it("song_url 缺少 contentId 时先取歌曲详情，并报告实际降为 128k 的 MP3", async () => {
    http.request
      .mockResolvedValueOnce(
        response(JSON.stringify({ code: "000000", info: "操作成功", data: [rawSong] })),
      )
      .mockResolvedValueOnce(
        response("", "https://freetyst.nf.migu.cn/public/signed.mp3?token=free", 206, {
          "content-type": "audio/mpeg",
          "content-range": "bytes 0-0/3499365",
        }),
      );

    const result = await mgSongUrl({
      songId: rawSong.songId,
      level: "hq",
    });
    const listenUrl = new URL(http.request.mock.calls[1][0].url);

    expect(result.body).toEqual({
      code: 200,
      data: {
        url: "https://freetyst.nf.migu.cn/public/signed.mp3?token=free",
        quality: "128k",
        format: "mp3",
        isFallback: true,
      },
    });
    expect(listenUrl.pathname).toBe("/MIGUM2.0/v1.0/content/sub/listenSong.do");
    expect(Object.fromEntries(listenUrl.searchParams)).toMatchObject({
      songId: rawSong.songId,
      contentId: rawSong.contentId,
      copyrightId: rawSong.copyrightId,
      toneFlag: "PQ",
      contentType: "2",
      resourceType: "2",
      ua: "Android_migu",
    });
    expect(http.request.mock.calls[1][0].headers.Range).toBe("bytes=0-0");
  });

  it("song_url 已获完整身份时不重复请求详情", async () => {
    http.request.mockResolvedValue(
      response("", "https://freetyst.nf.migu.cn/public/signed.flac?token=free", 206, {
        "content-type": "audio/flac",
      }),
    );

    const result = await mgSongUrl({
      songId: rawSong.songId,
      contentId: rawSong.contentId,
      copyrightId: rawSong.copyrightId,
      level: "lq",
    });

    expect(http.request).toHaveBeenCalledOnce();
    expect(result.body).toEqual({
      code: 200,
      data: {
        url: "https://freetyst.nf.migu.cn/public/signed.flac?token=free",
        quality: "128k",
        format: "flac",
        isFallback: false,
      },
    });
  });

  it("song_url 把未跳转的 JSON 错误当作取址失败", async () => {
    http.request.mockResolvedValue(
      response(JSON.stringify({ code: "200002", info: "参数校验失败" })),
    );

    await expect(
      mgSongUrl({
        songId: rawSong.songId,
        contentId: rawSong.contentId,
        copyrightId: rawSong.copyrightId,
      }),
    ).rejects.toMatchObject({
      name: PlatformRequestError.name,
      status: 502,
    });
  });

  it("lyric 从歌曲详情读取官方 lrcUrl 并返回原文与保留的链接", async () => {
    const song = { ...rawSong, trcUrl: "https://d.musicapp.migu.cn/data/oss/resource/trc" };
    const lrc = "[00:10.00]一盏离愁\n[00:21.15]孤单伫立在窗口";
    http.request
      .mockResolvedValueOnce(response(JSON.stringify({ code: "000000", info: "", data: [song] })))
      .mockResolvedValueOnce(
        response(lrc, song.lrcUrl, 200, { "content-type": "application/octet-stream" }),
      );

    const result = await mgLyric({ songId: song.songId });

    expect(result.body).toEqual({
      code: 200,
      lrc,
      lrcUrl: song.lrcUrl,
      mrcUrl: song.mrcUrl,
      trcUrl: song.trcUrl,
    });
    expect(http.request.mock.calls[1][0]).toMatchObject({ method: "GET", url: song.lrcUrl });
  });
});
