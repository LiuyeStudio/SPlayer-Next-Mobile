import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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

import { openPlatformLogin, parsePlatformCookies, setPlatformCookie } from "./platformAuth";
import { LOGIN_ERROR } from "./login-errors";

/** 模拟已登录的酷狗账号 */
const kugouProfile = {
  userId: "42",
  nickname: "测试用户",
  avatarUrl: "https://example.test/avatar.jpg",
  isVip: false,
};

/** 等待登录校验重试结束 */
const settle = async <T>(promise: Promise<T>): Promise<T> => {
  await vi.advanceTimersByTimeAsync(10_000);
  return promise;
};

describe("Android 五平台登录", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    http.clearCookies.mockResolvedValue(undefined);
    http.clearPlatformSession.mockResolvedValue(undefined);
    http.setCookies.mockResolvedValue(undefined);
    http.setPlatformCookies.mockResolvedValue(undefined);
    fetchPlatformProfile.mockResolvedValue(kugouProfile);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("解析带 Cookie 前缀、引号与空值的凭据", () => {
    expect(parsePlatformCookies('Cookie: uin="o123"; empty=; token=a=b')).toEqual({
      uin: "o123",
      token: "a=b",
    });
  });

  it("网页登录先清旧会话，再交官方接口确认新会话", async () => {
    const cookie = "KuGouToken=token; userid=42";
    http.openPlatformLogin.mockResolvedValue({ cookie });
    const result = await openPlatformLogin("kugou");
    expect(result).toEqual({ ok: true });
    expect(http.clearPlatformSession).toHaveBeenCalledWith({ platform: "kugou" });
    expect(http.clearCookies).toHaveBeenCalledWith({ domain: "kugou.com" });
    expect(http.openPlatformLogin).toHaveBeenCalledWith({ platform: "kugou" });
    expect(fetchPlatformProfile).toHaveBeenCalledWith("kugou");
  });

  it("用户取消网页登录时不进入账号校验", async () => {
    http.openPlatformLogin.mockResolvedValue({ canceled: true });
    await expect(openPlatformLogin("qqmusic")).resolves.toEqual({
      ok: false,
      error: LOGIN_ERROR.canceled,
      status: "canceled",
      reason: "user-canceled",
    });
    expect(fetchPlatformProfile).not.toHaveBeenCalled();
  });

  it("回传凭据缺少平台关键字段时不进入账号校验", async () => {
    http.openPlatformLogin.mockResolvedValue({ cookie: "sid=unknown" });
    await expect(openPlatformLogin("qqmusic")).resolves.toMatchObject({
      ok: false,
      error: LOGIN_ERROR.noCredential,
    });
    expect(fetchPlatformProfile).not.toHaveBeenCalled();
  });

  it("清旧会话失败时停止登录并返回 network", async () => {
    http.clearPlatformSession.mockRejectedValue(new Error("WebView 不可用"));
    await expect(openPlatformLogin("qqmusic")).resolves.toMatchObject({
      ok: false,
      error: LOGIN_ERROR.network,
      detail: "WebView 不可用",
    });
    expect(http.openPlatformLogin).not.toHaveBeenCalled();
  });

  it("服务端始终明确未登录时返回 verify-failed", async () => {
    http.openPlatformLogin.mockResolvedValue({ cookie: "pacmtoken=token" });
    fetchPlatformProfile.mockResolvedValue(null);
    const result = await settle(openPlatformLogin("migu"));
    expect(result).toEqual({ ok: false, error: LOGIN_ERROR.verifyFailed });
    expect(fetchPlatformProfile).toHaveBeenCalledTimes(6);
  });

  it("官方接口全部不可用时绝不按成功处理", async () => {
    http.openPlatformLogin.mockResolvedValue({ cookie: "pacmtoken=token" });
    fetchPlatformProfile.mockRejectedValue(new Error("接口不可达"));
    await expect(settle(openPlatformLogin("migu"))).resolves.toMatchObject({
      ok: false,
      error: LOGIN_ERROR.network,
    });
    expect(http.clearPlatformSession).toHaveBeenCalledTimes(2);
  });

  it("酷我网页登录由本地持久凭据确认后即可保存，不请求官方账号接口", async () => {
    const cookie = "userid=42; websid=token";
    http.openPlatformLogin.mockResolvedValue({ cookie });
    http.getPlatformCookies.mockResolvedValue({ cookie });
    await expect(openPlatformLogin("kuwo")).resolves.toEqual({ ok: true });
    expect(http.openPlatformLogin).toHaveBeenCalledWith({ platform: "kuwo" });
    expect(http.getPlatformCookies).toHaveBeenCalledWith({ platform: "kuwo" });
    expect(fetchPlatformProfile).not.toHaveBeenCalled();
  });

  it("酷我网页登录凭据未写入本地持久罐时清理会话并返回 no-credential", async () => {
    http.openPlatformLogin.mockResolvedValue({ cookie: "userid=42; sid=token" });
    http.getPlatformCookies.mockResolvedValue({ cookie: "other=value" });
    await expect(openPlatformLogin("kuwo")).resolves.toMatchObject({
      ok: false,
      error: LOGIN_ERROR.noCredential,
      status: "error",
      reason: "credential-missing",
    });
    expect(http.clearPlatformSession).toHaveBeenLastCalledWith({ platform: "kuwo" });
    expect(fetchPlatformProfile).not.toHaveBeenCalled();
  });

  it("旧客户端无法确认酷我本地持久凭据时明确拒绝并清理会话", async () => {
    const getPlatformCookies = http.getPlatformCookies;
    delete (http as Partial<typeof http>).getPlatformCookies;
    http.openPlatformLogin.mockResolvedValue({ cookie: "userid=42; sid=token" });
    try {
      await expect(openPlatformLogin("kuwo")).resolves.toMatchObject({
        ok: false,
        error: LOGIN_ERROR.unsupported,
      });
      expect(http.clearPlatformSession).toHaveBeenLastCalledWith({ platform: "kuwo" });
      expect(fetchPlatformProfile).not.toHaveBeenCalled();
    } finally {
      http.getPlatformCookies = getPlatformCookies;
    }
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
});

describe("Android 手动 cookie", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    http.setPlatformCookies.mockResolvedValue(undefined);
    http.setCookies.mockResolvedValue(undefined);
    fetchPlatformProfile.mockResolvedValue(kugouProfile);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("有效凭据写入对应平台而不落到其他域", async () => {
    const cookie = "uin=o123456; qm_keyst=key";
    await expect(setPlatformCookie("qqmusic", cookie)).resolves.toEqual({ ok: true });
    expect(http.setPlatformCookies).toHaveBeenCalledWith({ platform: "qqmusic", cookie });
    expect(http.setCookies).not.toHaveBeenCalled();
  });

  it("缺少关键字段时拒绝写入", async () => {
    await expect(setPlatformCookie("migu", "token=42")).resolves.toMatchObject({
      ok: false,
      error: LOGIN_ERROR.noCredential,
    });
    expect(http.setPlatformCookies).not.toHaveBeenCalled();
  });

  it("手动凭据未通过官方接口验证时清除并返回 verify-failed", async () => {
    fetchPlatformProfile.mockResolvedValue(null);
    await expect(
      settle(setPlatformCookie("qqmusic", "uin=o123456; qm_keyst=key")),
    ).resolves.toEqual({ ok: false, error: LOGIN_ERROR.verifyFailed });
    expect(http.setPlatformCookies).toHaveBeenCalledWith({
      platform: "qqmusic",
      cookie: "uin=o123456; qm_keyst=key",
    });
    expect(fetchPlatformProfile).toHaveBeenCalledTimes(6);
    expect(http.clearPlatformSession).toHaveBeenCalledWith({ platform: "qqmusic" });
    expect(http.clearCookies).toHaveBeenCalledWith({ domain: "qq.com" });
  });

  it("酷我手动凭据写入本地持久罐并确认后即可保存", async () => {
    const cookie = "userid=42; sid=token";
    http.getPlatformCookies.mockResolvedValue({ cookie });
    await expect(setPlatformCookie("kuwo", cookie)).resolves.toEqual({ ok: true });
    expect(http.setPlatformCookies).toHaveBeenCalledWith({ platform: "kuwo", cookie });
    expect(fetchPlatformProfile).not.toHaveBeenCalled();
  });

  it("酷我手动凭据未写入本地持久罐时清理并返回 no-credential", async () => {
    http.getPlatformCookies.mockResolvedValue({ cookie: "other=value" });
    await expect(setPlatformCookie("kuwo", "userid=42; sid=token")).resolves.toMatchObject({
      ok: false,
      error: LOGIN_ERROR.noCredential,
      status: "error",
      reason: "credential-missing",
    });
    expect(http.clearPlatformSession).toHaveBeenCalledWith({ platform: "kuwo" });
    expect(fetchPlatformProfile).not.toHaveBeenCalled();
  });

  it("凭据落盘失败时返回 storage", async () => {
    http.setPlatformCookies.mockRejectedValue(new Error("磁盘已满"));
    await expect(setPlatformCookie("migu", "pacmtoken=token")).resolves.toMatchObject({
      ok: false,
      error: LOGIN_ERROR.storage,
      detail: "磁盘已满",
    });
  });

  it("旧版插件不支持通用 cookie 写入时返回 unsupported", async () => {
    const setPlatform = http.setPlatformCookies;
    delete (http as Partial<typeof http>).setPlatformCookies;
    try {
      await expect(setPlatformCookie("qqmusic", "uin=o123; qm_keyst=key")).resolves.toMatchObject({
        ok: false,
        error: LOGIN_ERROR.unsupported,
      });
    } finally {
      http.setPlatformCookies = setPlatform;
    }
  });
});
