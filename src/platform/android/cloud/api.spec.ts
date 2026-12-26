import { beforeEach, describe, expect, it, vi } from "vitest";

const storage = vi.hoisted(() => ({
  pickAudioSongs: vi.fn(),
}));
const http = vi.hoisted(() => {
  let handler: ((frame: { uploadId: string; loaded: number; total: number }) => void) | undefined;
  return {
    /** 捕获原生事件处理器，测试里用来模拟原生进度推送 */
    emit: (frame: { uploadId: string; loaded: number; total: number }) => handler?.(frame),
    request: vi.fn(),
    uploadFile: vi.fn(),
    addListener: vi.fn(async (_event: string, listener: typeof handler) => {
      handler = listener;
      return { remove: vi.fn() };
    }),
  };
});
const upload = vi.hoisted(() => ({
  uploadSongToCloud: vi.fn(),
}));

vi.mock("../plugins/storage", () => ({ storagePlugin: storage }));
vi.mock("../plugins/http", () => ({ httpPlugin: http }));
vi.mock("./upload", () => ({ uploadSongToCloud: upload.uploadSongToCloud }));

import { createCloudApi } from "./api";

beforeEach(() => {
  vi.clearAllMocks();
});

describe("Android 云盘上传分组", () => {
  it("选择文件映射为 PickedSong，取消时返回空列表", async () => {
    storage.pickAudioSongs
      .mockResolvedValueOnce({
        canceled: false,
        songs: [{ uri: "content://doc/1", name: "a.mp3", size: 10 }],
      })
      .mockResolvedValueOnce({ canceled: true, songs: [] });

    const api = createCloudApi();
    await expect(api.pickSongs()).resolves.toEqual([
      { path: "content://doc/1", name: "a.mp3", size: 10 },
    ]);
    await expect(api.pickSongs()).resolves.toEqual([]);
  });

  it("上传成功原样返回编排结果，并推送阶段进度", async () => {
    upload.uploadSongToCloud.mockImplementation(
      async (
        _path: string,
        _uploadId: string,
        onProgress: (p: { stage: string; loaded: number; total: number }) => void,
      ) => {
        onProgress({ stage: "uploading", loaded: 0, total: 100 });
        onProgress({ stage: "finishing", loaded: 100, total: 100 });
        return { success: true, instant: true, songId: "9" };
      },
    );

    const api = createCloudApi();
    const received: { uploadId: string; stage: string }[] = [];
    const unsubscribe = api.onUploadProgress((p) => received.push({ ...p }));

    await expect(api.uploadSong("content://doc/1", "up-1")).resolves.toEqual({
      success: true,
      instant: true,
      songId: "9",
    });
    expect(received).toEqual([
      { uploadId: "up-1", stage: "uploading", loaded: 0, total: 100 },
      { uploadId: "up-1", stage: "finishing", loaded: 100, total: 100 },
    ]);

    unsubscribe();
    await api.uploadSong("content://doc/1", "up-2");
    expect(received).toHaveLength(2);
  });

  it("原生字节级进度帧补充 uploading 阶段后转发", async () => {
    const api = createCloudApi();
    const received: { uploadId: string; stage: string; loaded: number }[] = [];
    api.onUploadProgress((p) => received.push({ ...p }));

    http.emit({ uploadId: "up-9", loaded: 512, total: 1000 });
    expect(received).toEqual([{ uploadId: "up-9", stage: "uploading", loaded: 512, total: 1000 }]);
  });

  it("网易云业务错误转换为 errorCode，其余错误不带错误码", async () => {
    upload.uploadSongToCloud
      .mockRejectedValueOnce(new Error("netease 301: 需要登录"))
      .mockRejectedValueOnce(new Error("获取上传服务器地址失败"));

    const api = createCloudApi();
    await expect(api.uploadSong("content://doc/1", "up-1")).resolves.toEqual({
      success: false,
      instant: false,
      errorCode: 301,
    });
    await expect(api.uploadSong("content://doc/1", "up-2")).resolves.toEqual({
      success: false,
      instant: false,
      errorCode: undefined,
    });
  });

  it("进度退订可重复调用", async () => {
    const api = createCloudApi();
    const unsubscribe = api.onUploadProgress(() => {});
    expect(typeof unsubscribe).toBe("function");
    expect(() => {
      unsubscribe();
      unsubscribe();
    }).not.toThrow();
  });
});
