import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ApiPlatform } from "@shared/types/apis";

const http = vi.hoisted(() => ({
  clearCookies: vi.fn(),
  clearPlatformSession: vi.fn(),
  openPlatformLogin: vi.fn(),
  openNeteaseLogin: vi.fn(),
  setCookies: vi.fn(),
  setPlatformCookies: vi.fn(),
  getPlatformCookies: vi.fn(),
}));
const syncCookieMirror = vi.hoisted(() => vi.fn());
const clearCookieMirror = vi.hoisted(() => vi.fn());
const fetchPlatformProfile = vi.hoisted(() => vi.fn());

vi.mock("../plugins/http", () => ({ httpPlugin: http }));
vi.mock("./netease/session", () => ({ syncCookieMirror, clearCookieMirror }));
vi.mock("./platformProfiles", () => ({ fetchPlatformProfile }));

import {
  clearPlatformSession,
  fetchAndroidPlatformProfile,
  openPlatformLogin,
  parsePlatformCookies,
  setPlatformCookie,
} from "./platformAuth";
import { LOGIN_ERROR } from "./login-errors";

const neteaseProfile = {
  userId: "42",
  nickname: "测试用户",
  avatarUrl: "https://example.test/avatar.jpg",
  isVip: false,
};

const retiredPlatforms: ApiPlatform[] = ["qqmusic", "kugou", "kuwo", "migu"];

/** 等待登录校验重试结束 */
const settle = async <T>(promise: Promise<T>): Promise<T> => {
  await vi.advanceTimersByTimeAsync(10_000);
  return promise;
};

describe("Android 网易云登录", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    http.clearCookies.mockResolvedValue(undefined);
    http.clearPlatformSession.mockResolvedValue(undefined);
    http.setCookies.mockResolvedValue(undefined);
    http.setPlatformCookies.mockResolvedValue(undefined);
    http.openPlatformLogin.mockResolvedValue({ cookie: "MUSIC_U=token" });
    fetchPlatformProfile.mockResolvedValue(neteaseProfile);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("解析带 Cookie 前缀、引号与空值的凭据", () => {
    expect(parsePlatformCookies('Cookie: MUSIC_U="token"; empty=; extra=a=b')).toEqual({
      MUSIC_U: "token",
      extra: "a=b",
    });
  });

  it("网页登录先清旧会话，再交官方接口确认新会话", async () => {
    http.openPlatformLogin.mockResolvedValue({ cookie: "MUSIC_U=token" });
    const result = await openPlatformLogin("netease");
    expect(result).toEqual({ ok: true });
    expect(http.clearPlatformSession).toHaveBeenCalledWith({ platform: "netease" });
    expect(http.clearCookies).toHaveBeenCalledWith({ domain: "music.163.com" });
    expect(http.openPlatformLogin).toHaveBeenCalledWith({ platform: "netease" });
    expect(http.setCookies).toHaveBeenCalledWith({
      url: "https://music.163.com/weapi",
      cookie: "MUSIC_U=token",
    });
    expect(syncCookieMirror).toHaveBeenCalledWith(["MUSIC_U=token"]);
    expect(fetchPlatformProfile).toHaveBeenCalledWith("netease");
    expect(clearCookieMirror).toHaveBeenCalled();
  });

  it("用户取消网页登录时不进入账号校验", async () => {
    http.openPlatformLogin.mockResolvedValue({ canceled: true });
    await expect(openPlatformLogin("netease")).resolves.toEqual({
      ok: false,
      error: LOGIN_ERROR.canceled,
      status: "canceled",
      reason: "user-canceled",
    });
    expect(fetchPlatformProfile).not.toHaveBeenCalled();
  });

  it("回传凭据缺少 MUSIC_U 时清理会话且不进入账号校验", async () => {
    http.openPlatformLogin.mockResolvedValue({ cookie: "other=unknown" });
    await expect(openPlatformLogin("netease")).resolves.toMatchObject({
      ok: false,
      error: LOGIN_ERROR.noCredential,
      detail: "cookie 缺少 MUSIC_U",
    });
    expect(http.clearPlatformSession).toHaveBeenLastCalledWith({ platform: "netease" });
    expect(fetchPlatformProfile).not.toHaveBeenCalled();
  });

  it("清旧会话失败时停止登录并返回 network", async () => {
    http.clearPlatformSession.mockRejectedValue(new Error("WebView 不可用"));
    await expect(openPlatformLogin("netease")).resolves.toMatchObject({
      ok: false,
      error: LOGIN_ERROR.network,
      detail: "WebView 不可用",
    });
    expect(http.openPlatformLogin).not.toHaveBeenCalled();
  });

  it("服务端始终明确未登录时返回 verify-failed", async () => {
    fetchPlatformProfile.mockResolvedValue(null);
    await expect(settle(openPlatformLogin("netease"))).resolves.toEqual({
      ok: false,
      error: LOGIN_ERROR.verifyFailed,
    });
    expect(fetchPlatformProfile).toHaveBeenCalledTimes(6);
  });

  it("官方接口全部不可用时绝不按成功处理", async () => {
    fetchPlatformProfile.mockRejectedValue(new Error("接口不可达"));
    await expect(settle(openPlatformLogin("netease"))).resolves.toMatchObject({
      ok: false,
      error: LOGIN_ERROR.network,
    });
    expect(http.clearPlatformSession).toHaveBeenCalledTimes(2);
  });

  it("旧版插件仍可走网易云专用网页登录", async () => {
    const openPlatform = http.openPlatformLogin;
    const setPlatform = http.setPlatformCookies;
    delete (http as Partial<typeof http>).openPlatformLogin;
    delete (http as Partial<typeof http>).setPlatformCookies;
    try {
      http.openNeteaseLogin.mockResolvedValue({ cookie: "MUSIC_U=token" });
      await expect(settle(openPlatformLogin("netease"))).resolves.toEqual({ ok: true });
      expect(http.openNeteaseLogin).toHaveBeenCalledTimes(1);
      expect(http.setCookies).toHaveBeenCalledWith(
        expect.objectContaining({ url: "https://music.163.com/weapi" }),
      );
      expect(syncCookieMirror).toHaveBeenCalledWith(["MUSIC_U=token"]);
      await expect(setPlatformCookie("netease", "MUSIC_U=manual")).resolves.toEqual({ ok: true });
      expect(http.setCookies).toHaveBeenLastCalledWith({
        url: "https://music.163.com/weapi",
        cookie: "MUSIC_U=manual",
      });
    } finally {
      http.openPlatformLogin = openPlatform;
      http.setPlatformCookies = setPlatform;
    }
  });

  it("账号资料接口断网时向上传播异常，不伪装成已退出登录", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    fetchPlatformProfile.mockRejectedValue(new Error("网络不可用"));

    await expect(fetchAndroidPlatformProfile("netease")).rejects.toThrow("网络不可用");
    expect(warn).toHaveBeenCalledWith("[netease] 获取账号资料失败", "网络不可用");
  });
});

describe("Android 手动 cookie", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    http.setPlatformCookies.mockResolvedValue(undefined);
    http.setCookies.mockResolvedValue(undefined);
    fetchPlatformProfile.mockResolvedValue(neteaseProfile);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("网易云有效凭据写入持久罐、镜像并验证", async () => {
    await expect(setPlatformCookie("netease", "MUSIC_U=manual")).resolves.toEqual({ ok: true });
    expect(http.setPlatformCookies).toHaveBeenCalledWith({
      platform: "netease",
      cookie: "MUSIC_U=manual",
    });
    expect(syncCookieMirror).toHaveBeenCalledWith(["MUSIC_U=manual"]);
    expect(fetchPlatformProfile).toHaveBeenCalledWith("netease");
    expect(http.setCookies).not.toHaveBeenCalled();
  });

  it("缺少 MUSIC_U 时拒绝写入", async () => {
    await expect(setPlatformCookie("netease", "token=42")).resolves.toMatchObject({
      ok: false,
      error: LOGIN_ERROR.noCredential,
      detail: "cookie 缺少 MUSIC_U",
    });
    expect(http.setPlatformCookies).not.toHaveBeenCalled();
  });

  it("手动凭据未通过官方接口验证时清除并返回 verify-failed", async () => {
    fetchPlatformProfile.mockResolvedValue(null);
    await expect(settle(setPlatformCookie("netease", "MUSIC_U=manual"))).resolves.toEqual({
      ok: false,
      error: LOGIN_ERROR.verifyFailed,
    });
    expect(http.setPlatformCookies).toHaveBeenCalledWith({
      platform: "netease",
      cookie: "MUSIC_U=manual",
    });
    expect(fetchPlatformProfile).toHaveBeenCalledTimes(6);
    expect(http.clearPlatformSession).toHaveBeenCalledWith({ platform: "netease" });
    expect(http.clearCookies).toHaveBeenCalledWith({ domain: "music.163.com" });
  });

  it("凭据落盘失败时返回 storage", async () => {
    http.setPlatformCookies.mockRejectedValue(new Error("磁盘已满"));
    await expect(setPlatformCookie("netease", "MUSIC_U=manual")).resolves.toMatchObject({
      ok: false,
      error: LOGIN_ERROR.storage,
      detail: "磁盘已满",
    });
  });

  it("缺少可用的 cookie 写入接口时返回 storage 且不镜像或验证", async () => {
    const setPlatform = http.setPlatformCookies;
    const setCookies = http.setCookies;
    delete (http as Partial<typeof http>).setPlatformCookies;
    delete (http as Partial<typeof http>).setCookies;
    try {
      await expect(setPlatformCookie("netease", "MUSIC_U=manual")).resolves.toMatchObject({
        ok: false,
        error: LOGIN_ERROR.storage,
      });
      expect(http.clearPlatformSession).not.toHaveBeenCalled();
      expect(fetchPlatformProfile).not.toHaveBeenCalled();
      expect(syncCookieMirror).not.toHaveBeenCalled();
    } finally {
      http.setPlatformCookies = setPlatform;
      http.setCookies = setCookies;
    }
  });
});

describe("Android 已下线的非网易云登录", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it.each(retiredPlatforms)("%s 网页登录在调用原生前明确拒绝", async (platform) => {
    await expect(openPlatformLogin(platform)).resolves.toMatchObject({
      ok: false,
      error: LOGIN_ERROR.unsupported,
      status: "unsupported",
      reason: "unsupported-platform",
    });
    expect(http.clearCookies).not.toHaveBeenCalled();
    expect(http.clearPlatformSession).not.toHaveBeenCalled();
    expect(http.openPlatformLogin).not.toHaveBeenCalled();
    expect(http.openNeteaseLogin).not.toHaveBeenCalled();
    expect(fetchPlatformProfile).not.toHaveBeenCalled();
    expect(clearCookieMirror).not.toHaveBeenCalled();
  });

  it.each(retiredPlatforms)("%s 手动 cookie 在调用原生前明确拒绝", async (platform) => {
    await expect(setPlatformCookie(platform, "token=manual")).resolves.toMatchObject({
      ok: false,
      error: LOGIN_ERROR.unsupported,
      status: "unsupported",
      reason: "unsupported-platform",
    });
    expect(http.setCookies).not.toHaveBeenCalled();
    expect(http.setPlatformCookies).not.toHaveBeenCalled();
    expect(http.clearCookies).not.toHaveBeenCalled();
    expect(http.clearPlatformSession).not.toHaveBeenCalled();
    expect(fetchPlatformProfile).not.toHaveBeenCalled();
    expect(syncCookieMirror).not.toHaveBeenCalled();
  });

  it.each(retiredPlatforms)("%s 会话清理与资料查询不调用原生", async (platform) => {
    await expect(clearPlatformSession(platform)).rejects.toThrow("Android 仅支持网易云音乐登录");
    await expect(fetchAndroidPlatformProfile(platform)).resolves.toBeNull();
    expect(http.clearCookies).not.toHaveBeenCalled();
    expect(http.clearPlatformSession).not.toHaveBeenCalled();
    expect(fetchPlatformProfile).not.toHaveBeenCalled();
    expect(clearCookieMirror).not.toHaveBeenCalled();
  });

  it("平台账号适配器只暴露网易云", async () => {
    const { androidPlatformAccountAdapters } = await import("@/apis/login/android");
    expect(Object.keys(androidPlatformAccountAdapters)).toEqual(["netease"]);
  });
});
