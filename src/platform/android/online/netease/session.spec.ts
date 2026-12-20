import { beforeEach, describe, expect, it, vi } from "vitest";

const http = vi.hoisted(() => ({
  getPlatformCookies: vi.fn(),
}));

vi.mock("../../plugins/http", () => ({ httpPlugin: http }));

type SessionModule = typeof import("./session");

/**
 * 重新加载会话模块，确保内存镜像与恢复状态相互隔离
 * @returns 新的会话模块
 */
const loadSession = async (): Promise<SessionModule> => {
  vi.resetModules();
  return import("./session");
};

describe("网易云 Cookie 内存镜像", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
  });

  it("加载时清除旧明文镜像，且同步与恢复都不再写 localStorage", async () => {
    localStorage.setItem("splayer.android.netease.cookies", "MUSIC_U=legacy-secret");
    const session = await loadSession();
    expect(localStorage.length).toBe(0);

    session.syncCookieMirror([
      "MUSIC_U=abc; Path=/; HttpOnly",
      "OTHER=keep-out",
      'MUSIC_A="quoted"',
      "NMTID=ok",
      "__csrf=csrf",
    ]);
    http.getPlatformCookies.mockResolvedValue({
      canceled: false,
      cookie: "MUSIC_U=from-jar; VIP=ignored; __csrf=from-jar",
    });
    await session.hydrateCookieMirror();

    expect(session.getCookies()).toEqual({
      MUSIC_U: "from-jar",
      MUSIC_A: "quoted",
      NMTID: "ok",
      __csrf: "from-jar",
    });
    expect(localStorage.length).toBe(0);
  });

  it("恢复只接受白名单字段、有界值，并忽略超长和空值", async () => {
    const session = await loadSession();
    http.getPlatformCookies.mockResolvedValue({
      canceled: false,
      cookie: `MUSIC_U=ok; OTHER=secret; MUSIC_A=${"a".repeat(4097)}; NMTID=; __csrf=${"b".repeat(4096)}`,
    });
    await session.hydrateCookieMirror();
    expect(session.getCookies()).toEqual({
      MUSIC_U: "ok",
      __csrf: "b".repeat(4096),
    });
  });

  it("Max-Age 为零或负数时删除对应 cookie", async () => {
    const session = await loadSession();
    session.syncCookieMirror(["MUSIC_U=old", "NMTID=old", "MUSIC_A=old"]);
    session.syncCookieMirror([
      "MUSIC_U=; Max-Age=0",
      "NMTID=new; max-age=-1",
      "MUSIC_A=; max-age=3600",
    ]);
    expect(session.getCookies()).toEqual({});
  });

  it("并发恢复只读取一次原生罐", async () => {
    const session = await loadSession();
    let resolveRead!: (value: { canceled: boolean; cookie: string }) => void;
    http.getPlatformCookies.mockReturnValue(
      new Promise((resolve) => {
        resolveRead = resolve;
      }),
    );

    const first = session.hydrateCookieMirror();
    const second = session.hydrateCookieMirror();
    expect(second).toBe(first);
    await Promise.resolve();
    expect(http.getPlatformCookies).toHaveBeenCalledTimes(1);

    resolveRead({ canceled: false, cookie: "MUSIC_U=once; OTHER=ignored" });
    await first;
    expect(session.getCookies()).toEqual({ MUSIC_U: "once" });
    await session.hydrateCookieMirror();
    expect(http.getPlatformCookies).toHaveBeenCalledTimes(1);
  });

  it("清理期间返回的旧恢复结果不会写回镜像", async () => {
    const session = await loadSession();
    let resolveFirst!: (value: { canceled: boolean; cookie: string }) => void;
    http.getPlatformCookies
      .mockReturnValueOnce(
        new Promise((resolve) => {
          resolveFirst = resolve;
        }),
      )
      .mockResolvedValueOnce({ canceled: false, cookie: "MUSIC_U=new" });

    const oldTask = session.hydrateCookieMirror();
    session.clearCookieMirror();
    const newTask = session.hydrateCookieMirror();
    resolveFirst({ canceled: false, cookie: "MUSIC_U=stale" });
    await Promise.all([oldTask, newTask]);

    expect(session.getCookies()).toEqual({ MUSIC_U: "new" });
    expect(http.getPlatformCookies).toHaveBeenCalledTimes(2);
  });

  it("原生读取失败不阻断请求，并允许下次重试", async () => {
    const session = await loadSession();
    http.getPlatformCookies.mockRejectedValueOnce(new Error("bridge down"));
    await expect(session.hydrateCookieMirror()).resolves.toBeUndefined();
    expect(session.getCookies()).toEqual({});

    http.getPlatformCookies.mockResolvedValueOnce({ canceled: false, cookie: "NMTID=retry" });
    await session.hydrateCookieMirror();
    expect(session.getCookies()).toEqual({ NMTID: "retry" });
  });

  it("原生返回已取消时不采用其中的 cookie", async () => {
    const session = await loadSession();
    http.getPlatformCookies.mockResolvedValue({ canceled: true, cookie: "MUSIC_U=leak" });
    await session.hydrateCookieMirror();
    expect(session.getCookies()).toEqual({});
  });
});
