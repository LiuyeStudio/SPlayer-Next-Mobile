import { beforeEach, describe, expect, it, vi } from "vitest";

const storage = vi.hoisted(() => ({
  probeAudio: vi.fn(),
  computeAudioMd5: vi.fn(),
}));
const http = vi.hoisted(() => ({
  request: vi.fn(),
  uploadFile: vi.fn(),
}));
const netease = vi.hoisted(() => ({
  request: vi.fn(),
}));

vi.mock("../plugins/storage", () => ({ storagePlugin: storage }));
vi.mock("../plugins/http", () => ({ httpPlugin: http }));
vi.mock("../online/netease/transport", () => ({
  NeteaseRequestError: class NeteaseRequestError extends Error {
    /**
     * @param message - 错误描述
     * @param status - 业务状态码
     * @param body - 响应体
     */
    constructor(
      message: string,
      readonly status: number,
      readonly body: Record<string, unknown>,
    ) {
      super(message);
    }
  },
  request: netease.request,
}));

import { uploadSongToCloud } from "./upload";

/** 查重接口的固定成功响应 */
const checkResponse = (needUpload: boolean) => ({
  status: 200,
  body: { code: 200, needUpload, songId: 7 },
});

beforeEach(() => {
  storage.probeAudio.mockResolvedValue({
    uri: "content://doc/1",
    title: "晴天",
    artist: "周杰伦",
    album: "叶惠美",
    displayName: "jay-qingtian.mp3",
    size: 1000,
  });
  storage.computeAudioMd5.mockResolvedValue({ md5: "abc123" });
  http.request.mockResolvedValue({ status: 200, body: '{"upload":["nos-1"]}' });
  http.uploadFile.mockResolvedValue({ status: 200, body: "", finalUrl: "https://nos-1/x" });
});

describe("Android 云盘上传编排", () => {
  it("秒传路径不再申请上传凭据，直接导入并返回 songId", async () => {
    netease.request
      .mockResolvedValueOnce(checkResponse(false))
      .mockResolvedValueOnce({
        status: 200,
        body: { code: 200, data: [{ upload: 0, songId: 99 }] },
      })
      .mockResolvedValueOnce({ status: 200, body: { code: 200 } });

    const progress: string[] = [];
    const result = await uploadSongToCloud("content://doc/1", "up-1", (p) =>
      progress.push(p.stage),
    );

    expect(result).toEqual({ success: true, instant: true, songId: "99" });
    expect(progress).toEqual(["checking", "finishing"]);
    expect(netease.request).toHaveBeenCalledTimes(3);
    expect(netease.request.mock.calls[0][0]).toBe("/api/cloud/upload/check");
    expect(netease.request.mock.calls[1][0]).toBe("/api/cloud/upload/check/v2");
    expect(netease.request.mock.calls[2][0]).toBe("/api/cloud/user/song/import");
    expect(http.uploadFile).not.toHaveBeenCalled();
  });

  it("非秒传路径走 token 申请、NOS 直传、提交信息与发布", async () => {
    netease.request
      .mockResolvedValueOnce(checkResponse(true))
      .mockResolvedValueOnce({
        status: 200,
        body: { code: 200, result: { token: "tok", objectKey: "a/b", resourceId: "r1" } },
      })
      .mockResolvedValueOnce({ status: 200, body: { code: 200, songId: "42" } })
      .mockResolvedValueOnce({ status: 200, body: { code: 200 } });

    const progress: string[] = [];
    const result = await uploadSongToCloud("content://doc/1", "up-1", (p) =>
      progress.push(p.stage),
    );

    expect(result).toEqual({ success: true, instant: false, songId: "42" });
    expect(progress).toEqual(["checking", "uploading", "finishing"]);
    expect(http.uploadFile).toHaveBeenCalledWith(
      expect.objectContaining({
        url: expect.stringContaining("nos-1/jd-musicrep-privatecloud-audio-public/a%2Fb"),
        headers: { "x-nos-token": "tok", "Content-MD5": "abc123", "Content-Type": "audio/mpeg" },
        uri: "content://doc/1",
        uploadId: "up-1",
      }),
    );
    expect(netease.request.mock.calls[1][2]).toEqual({ crypto: "weapi" });
  });

  it("NOS 非 2xx 直接失败，不再提交云盘信息", async () => {
    netease.request.mockResolvedValueOnce(checkResponse(true)).mockResolvedValueOnce({
      status: 200,
      body: { code: 200, result: { token: "tok", objectKey: "a/b", resourceId: "r1" } },
    });
    http.uploadFile.mockResolvedValue({ status: 500, body: "boom", finalUrl: "https://nos-1/x" });

    await expect(uploadSongToCloud("content://doc/1", "up-1", () => {})).rejects.toThrow(
      "NOS 500: boom",
    );
    expect(netease.request).toHaveBeenCalledTimes(2);
  });

  it("读不到文件大小时直接失败，不发起查重", async () => {
    storage.probeAudio.mockResolvedValue({
      uri: "content://doc/1",
      title: "",
      artist: "",
      album: "",
      displayName: "",
      size: 0,
    });

    await expect(uploadSongToCloud("content://doc/1", "up-1", () => {})).rejects.toThrow(
      "无法读取文件大小",
    );
    expect(netease.request).not.toHaveBeenCalled();
  });

  it("查重结果缺少上传标识时报错", async () => {
    netease.request.mockResolvedValueOnce({ status: 200, body: { code: 200 } });

    await expect(uploadSongToCloud("content://doc/1", "up-1", () => {})).rejects.toThrow(
      "云盘查重结果缺少上传标识",
    );
  });
});
