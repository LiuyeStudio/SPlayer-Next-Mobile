import { beforeEach, describe, expect, it, vi } from "vitest";

const http = vi.hoisted(() => ({ request: vi.fn() }));

vi.mock("../plugins/http", () => ({ httpPlugin: http }));

import { fetchPlatformProfile } from "./platformProfiles";

const account = {
  id: 9527,
  userName: "云村村民",
  anonimous: false,
  avatarUrl: "http://example.test/account.jpg",
};

const profile = {
  userId: 9527,
  nickname: "离线也可见",
  avatarUrl: "http://example.test/avatar.jpg",
  vipType: 11,
};

/**
 * 模拟官方账号接口响应
 * @param body - 字符串按原样返回，其余序列化为 JSON
 * @param status - HTTP 状态码
 */
const mockResponse = (body: unknown, status = 200): void => {
  http.request.mockResolvedValue({
    status,
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
};

describe("Android 网易云账号资料探测", () => {
  beforeEach(() => {
    http.request.mockReset();
  });

  it("返回直接给出的已登录账号资料", async () => {
    mockResponse({ code: 200, account, profile });

    await expect(fetchPlatformProfile("netease")).resolves.toEqual({
      userId: "9527",
      nickname: "离线也可见",
      avatarUrl: "https://example.test/avatar.jpg",
      isVip: true,
      vipLevel: 11,
    });
    expect(http.request).toHaveBeenCalledWith({
      url: "https://music.163.com/api/w/nuser/account/get",
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: "",
    });
  });

  it("兼容外层 data 包装的账号资料", async () => {
    mockResponse({ data: { code: 200, account, profile } });

    await expect(fetchPlatformProfile("netease")).resolves.toMatchObject({
      userId: "9527",
      nickname: "离线也可见",
    });
  });

  it("业务码 301 视为明确未登录", async () => {
    mockResponse({ code: 301, msg: "需要登录" });

    await expect(fetchPlatformProfile("netease")).resolves.toBeNull();
  });

  it("data 包装内的字符串业务码 301 同样视为明确未登录", async () => {
    mockResponse({ data: { code: "301", msg: "需要登录" } });

    await expect(fetchPlatformProfile("netease")).resolves.toBeNull();
  });

  it("账号标记为匿名时视为明确未登录", async () => {
    mockResponse({ code: 200, account: { ...account, anonimous: true }, profile: null });

    await expect(fetchPlatformProfile("netease")).resolves.toBeNull();
  });

  it("业务码 200 且账号资料为空时视为明确未登录", async () => {
    mockResponse({ code: 200, account: null, profile: null });

    await expect(fetchPlatformProfile("netease")).resolves.toBeNull();
  });

  it.each([502, -460, 400])("业务码 %s 视为接口异常，不能当成未登录", async (code) => {
    mockResponse({ code, msg: "服务暂时不可用" });

    await expect(fetchPlatformProfile("netease")).rejects.toThrow(
      `网易云账号接口业务异常：${code}`,
    );
  });

  it("HTTP 200 但返回 HTML 时视为协议异常", async () => {
    mockResponse("<html><body>captive portal</body></html>");

    await expect(fetchPlatformProfile("netease")).rejects.toThrow(
      "网易云账号接口响应不是有效 JSON",
    );
  });

  it("HTTP 200 但响应为空对象时视为协议异常", async () => {
    mockResponse({});

    await expect(fetchPlatformProfile("netease")).rejects.toThrow("网易云账号接口响应缺少账号资料");
  });

  it("HTTP 200 但业务码 200 且缺少账号字段时视为协议异常", async () => {
    mockResponse({ code: 200 });

    await expect(fetchPlatformProfile("netease")).rejects.toThrow("网易云账号接口响应缺少账号资料");
  });

  it("业务码不是数字时视为协议异常", async () => {
    mockResponse({ code: "oops" });

    await expect(fetchPlatformProfile("netease")).rejects.toThrow("网易云账号接口业务码异常：oops");
  });

  it("HTTP 状态非 200 时抛出，不伪装成未登录", async () => {
    mockResponse({ code: 301, msg: "需要登录" }, 503);

    await expect(fetchPlatformProfile("netease")).rejects.toThrow("网易云账号接口返回 503");
  });

  it("非网易云平台不发起请求并视为没有资料", async () => {
    await expect(fetchPlatformProfile("qqmusic")).resolves.toBeNull();
    expect(http.request).not.toHaveBeenCalled();
  });
});
