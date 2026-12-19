import { beforeEach, describe, expect, it, vi } from "vitest";

const http = vi.hoisted(() => ({
  request: vi.fn(),
  getPlatformCookies: vi.fn(),
  setCookies: vi.fn(),
}));

vi.mock("../../plugins/http", () => ({ httpPlugin: http }));

import { callMigu } from "./api";
import { createOnlineApisApi } from "../index";
import { mgHeartMode, mgListenFreely, mgTodayRecommend } from "./endpoints/recommend";
import {
  MIGU_LOGIN_REQUIRED_MESSAGE,
  MiguRecommendAuthError,
  parseRotatedMiguPacmtoken,
  readMiguPacmtoken,
  requestMiguPersonalized,
} from "./session";
import { PlatformRequestError } from "../http";

const ok = (body: Record<string, unknown>, headers: Record<string, string> = {}) => ({
  status: 200,
  headers,
  body: JSON.stringify(body),
});

/** 当天/畅听等成功响应的业务外壳 */
const success = (data: unknown = []) => ok({ code: "000000", info: "操作成功", data });

describe("咪咕 pacmtoken 读取与轮换", () => {
  it("从同名 Cookie 中取最后一个非空值并忽略其他平台", () => {
    expect(
      readMiguPacmtoken(
        "MUSIC_U=netease; pacmtoken=first; foo=bar; pacmtoken=second; mgsession=abc",
      ),
    ).toBe("second");
    expect(readMiguPacmtoken("MUSIC_U=abc; foo=pacmtoken=fake")).toBe("");
    expect(readMiguPacmtoken("pacmtoken=")).toBe("");
    expect(readMiguPacmtoken("pacmtoken=bad\r\nX-Injected: 1")).toBe("");
  });

  it("从原生合并的 Set-Cookie 读取新值并忽略 Expires 中的逗号", () => {
    expect(
      parseRotatedMiguPacmtoken({
        "set-cookie":
          "foo=bar; Expires=Sat, 19 Dec 2026 23:59:59 GMT, pacmtoken=next-token; Path=/; HttpOnly; Expires=Sun, 20 Dec 2026 23:59:59 GMT",
      }),
    ).toBe("next-token");
    expect(parseRotatedMiguPacmtoken({ "Set-Cookie": "pacmtoken=quoted-token; Path=/" })).toBe(
      "quoted-token",
    );
    expect(parseRotatedMiguPacmtoken({ "x-other": "pacmtoken=wrong" })).toBe("");
  });

  it("删除 Cookie 或值非法时不返回可写回的新凭据", () => {
    expect(parseRotatedMiguPacmtoken({ "set-cookie": "pacmtoken=; Max-Age=0" })).toBe("");
    expect(
      parseRotatedMiguPacmtoken({
        "set-cookie":
          "pacmtoken=expired-value; Expires=Thu, 01-Jan-1970 00:00:00 GMT; Max-Age=0; Path=/",
      }),
    ).toBe("");
    expect(parseRotatedMiguPacmtoken({ "set-cookie": "pacmtoken=bad\r\nX-Evil: 1; Path=/" })).toBe(
      "",
    );
  });
});

describe("咪咕个性化登录态", () => {
  beforeEach(() => {
    http.request.mockReset();
    http.getPlatformCookies.mockReset().mockResolvedValue({ cookie: "other=1; pacmtoken=current" });
    http.setCookies.mockReset().mockResolvedValue(undefined);
    http.request.mockResolvedValue(success({ items: [{ id: "demo" }] }));
  });

  it("没有 pacmtoken 时在发请求前返回可识别的未登录错误", async () => {
    http.getPlatformCookies.mockResolvedValue({ cookie: "MUSIC_U=other-platform-only" });
    await expect(callMigu("today_recommend")).rejects.toMatchObject({
      name: "MiguRecommendAuthError",
      status: 401,
      message: MIGU_LOGIN_REQUIRED_MESSAGE,
      body: { code: "290001", info: "请先登录" },
    });
    expect(http.request).not.toHaveBeenCalled();
  });

  it("原生插件不支持读取持久罐时明确拒绝而非匿名请求", async () => {
    Object.assign(http, { getPlatformCookies: undefined });
    try {
      await expect(mgTodayRecommend({})).rejects.toBeInstanceOf(MiguRecommendAuthError);
      expect(http.request).not.toHaveBeenCalled();
    } finally {
      Object.assign(http, { getPlatformCookies: vi.fn() });
    }
  });

  it("今日推荐使用原生持久凭据发送 GET，查询串与 H5 页面一致", async () => {
    const result = await callMigu("today_recommend");
    expect(http.getPlatformCookies).toHaveBeenCalledWith({ platform: "migu" });
    expect(http.request).toHaveBeenCalledTimes(1);
    expect(http.request).toHaveBeenCalledWith({
      url: "https://app.c.nf.migu.cn/pc/v1.0/template/todayRecommendList/release?actionId=1&index=1&templateVersion=5",
      method: "GET",
      headers: {
        "User-Agent": expect.stringContaining("Android"),
        Accept: "application/json",
        Cookie: "pacmtoken=current",
      },
      timeoutMs: 20000,
      useCookies: true,
    });
    expect(http.request.mock.calls[0][0].headers.Cookie).not.toContain("other=");
    expect(result).toMatchObject({
      status: 200,
      body: { code: "000000", data: { items: [{ id: "demo" }] } },
    });
  });

  it.each([
    ["code 290001", ok({ code: "290001", info: "请先登录" })],
    ["业务说明表示登录失效", ok({ code: "500", info: "登录已过期，请重新登录" })],
    ["HTTP 401", { status: 401, headers: {}, body: JSON.stringify({ code: "401" }) }],
  ])("%s 统一归为登录错误并保留响应体", async (_name, response) => {
    http.request.mockResolvedValue(response);
    await expect(requestMiguPersonalized("/test")).rejects.toMatchObject({
      name: "MiguRecommendAuthError",
      status: 401,
      message: MIGU_LOGIN_REQUIRED_MESSAGE,
      body: JSON.parse(response.body),
    });
  });

  it.each([
    ["匿名调用缺少设备号", ok({ code: "200205", info: "手机号和IMEI不能同时为空" }), "200205"],
    ["未知业务失败", ok({ code: "123456", msg: "系统繁忙" }), "123456"],
    ["响应缺少业务码", ok({ data: [] }), "缺少业务码"],
  ])("%s 不误判为登录失效", async (_name, response, expectedCode) => {
    http.request.mockResolvedValue(response);
    const error = await requestMiguPersonalized("/test").catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(PlatformRequestError);
    expect(error).not.toBeInstanceOf(MiguRecommendAuthError);
    expect((error as PlatformRequestError).message).toContain(expectedCode);
    expect((error as PlatformRequestError).body).toMatchObject(
      JSON.parse(response.body) as Record<string, unknown>,
    );
  });

  it("非 JSON 或 HTTP 非鉴权失败给出通用请求错误", async () => {
    http.request.mockResolvedValueOnce({
      status: 200,
      headers: {},
      body: "<html>challenge</html>",
    });
    await expect(requestMiguPersonalized("/test")).rejects.toThrow("咪咕接口响应不是合法 JSON");
    http.request.mockResolvedValueOnce({ status: 503, headers: {}, body: "upstream unavailable" });
    await expect(requestMiguPersonalized("/test")).rejects.toMatchObject({
      status: 503,
      message: "咪咕接口返回 503",
    });
  });

  it("原生 CookieJar 已保存轮换值时不再写入重复作用域", async () => {
    http.getPlatformCookies
      .mockResolvedValueOnce({ cookie: "pacmtoken=old-token" })
      .mockResolvedValueOnce({ cookie: "pacmtoken=rotated-token" });
    http.request.mockResolvedValue(
      ok(
        { code: "000000", data: [] },
        {
          "set-cookie":
            "foo=bar; Expires=Sat, 19 Dec 2026 23:59:59 GMT; Path=/, pacmtoken=rotated-token; Path=/; HttpOnly",
        },
      ),
    );
    await expect(mgTodayRecommend({})).resolves.toMatchObject({ status: 200 });
    expect(http.getPlatformCookies).toHaveBeenCalledTimes(2);
    expect(http.setCookies).not.toHaveBeenCalled();
  });

  it("原生持久罐未读到新值时在 migu.cn 域兜底写回，不丢失本次成功响应", async () => {
    http.getPlatformCookies
      .mockResolvedValueOnce({ cookie: "pacmtoken=old-token" })
      .mockResolvedValueOnce({ cookie: "pacmtoken=old-token" });
    http.request.mockResolvedValue(
      ok(
        { code: "000000", data: [1] },
        { "set-cookie": "pacmtoken=rotated-token; Path=/; HttpOnly" },
      ),
    );
    await expect(mgTodayRecommend({})).resolves.toMatchObject({ status: 200 });
    expect(http.setCookies).toHaveBeenCalledWith({
      url: "https://migu.cn/",
      cookie: "pacmtoken=rotated-token",
    });
  });

  it("兜底写回失败仍返回已成功的数据，且通知原生层保留其判断", async () => {
    const warning = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    http.getPlatformCookies.mockResolvedValue({ cookie: "pacmtoken=old-token" });
    http.setCookies.mockRejectedValue(new Error("cookie storage unavailable"));
    http.request.mockResolvedValue(
      ok({ code: "000000", data: [2] }, { "set-cookie": "pacmtoken=rotated-token; Path=/" }),
    );
    const response = await mgTodayRecommend({});
    expect(response.body).toMatchObject({ code: "000000", data: [2] });
    expect(warning).toHaveBeenCalledTimes(1);
  });

  it("响应头删除凭据时不写回，也不把原值当作轮换值", async () => {
    http.request.mockResolvedValue(
      ok(
        { code: "000000", data: [] },
        { "set-cookie": "pacmtoken=current; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT" },
      ),
    );
    await expect(mgTodayRecommend({})).resolves.toMatchObject({ status: 200 });
    expect(http.getPlatformCookies).toHaveBeenCalledTimes(1);
    expect(http.setCookies).not.toHaveBeenCalled();
  });
});

describe("咪咕个性化推荐入口", () => {
  beforeEach(() => {
    http.request.mockReset().mockResolvedValue(success({ list: [] }));
    http.getPlatformCookies.mockReset().mockResolvedValue({ cookie: "pacmtoken=current" });
    http.setCookies.mockReset().mockResolvedValue(undefined);
  });

  it("心动模式要求明确的咪咕种子歌曲 id，编码后作为 query", async () => {
    await expect(callMigu("heart_mode", {})).rejects.toMatchObject({
      status: 400,
      body: { code: "INVALID_PARAM" },
    });
    await expect(callMigu("heart_mode", { songId: "  " })).rejects.toThrow("songId");
    expect(http.request).not.toHaveBeenCalled();

    await callMigu("heart_mode", { songId: "600123&x=1" });
    expect(http.request.mock.calls[0][0].url).toBe(
      "https://app.c.nf.migu.cn/MIGUM3.0/resource-dataloader/recommend-song-listen/v1.0?songId=600123%26x%3D1",
    );
    expect(http.request.mock.calls[0][0].method).toBe("GET");
  });

  it("畅听模式默认 modelId=701000 且允许调用方指定场景", async () => {
    await mgListenFreely({});
    expect(http.request.mock.calls[0][0].url).toBe(
      "https://app.c.nf.migu.cn/resource-dataloader/recommend/listen-freely/v2.0?modelId=701000",
    );
    await callMigu("listen_freely", { modelId: "701001" });
    expect(http.request.mock.calls[1][0].url).toBe(
      "https://app.c.nf.migu.cn/resource-dataloader/recommend/listen-freely/v2.0?modelId=701001",
    );
    await mgListenFreely({ modelId: "" });
    expect(http.request.mock.calls[2][0].url).toContain("modelId=701000");
  });

  it.each(["today_recommend", "heart_mode", "listen_freely"])(
    "适配器注册 %s 并经统一 callMigu 返回原始业务数据",
    async (name) => {
      const params = name === "heart_mode" ? { songId: "600123" } : {};
      const result = await callMigu(name, params);
      expect(result).toMatchObject({ status: 200, body: { code: "000000", data: { list: [] } } });
    },
  );

  it("心动模式拒绝未登录而不是返回匿名批次", async () => {
    http.getPlatformCookies.mockResolvedValue({ cookie: "" });
    await expect(mgHeartMode({ songId: "600123" })).rejects.toBeInstanceOf(MiguRecommendAuthError);
    expect(http.request).not.toHaveBeenCalled();
  });

  it("统一在线 API 保留咪咕未登录状态，供界面区分匿名/登录不可用", async () => {
    http.getPlatformCookies.mockResolvedValue({ cookie: "" });
    const result = await createOnlineApisApi().call("migu", "today_recommend", {});
    expect(result).toMatchObject({
      ok: false,
      status: 401,
      error: MIGU_LOGIN_REQUIRED_MESSAGE,
      body: { code: "290001", info: "请先登录" },
    });
  });
});
