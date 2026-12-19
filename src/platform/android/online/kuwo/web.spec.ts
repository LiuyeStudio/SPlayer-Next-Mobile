/**
 * 酷我官方匿名接口的请求、签名与映射测试
 */

import { beforeEach, describe, expect, it, vi } from "vitest";
import { PlatformRequestError } from "../http";
import { callKuwo } from "./api";
import {
  computeKuwoSecret,
  KUWO_ANON_COOKIE_NAME,
  KUWO_WEB_UA,
  resetKuwoWebCookie,
  webGet,
} from "./web";

const { requestMock } = vi.hoisted(() => ({ requestMock: vi.fn() }));

vi.mock("../../plugins/http", () => ({
  httpPlugin: { request: requestMock },
}));

/** 测试关心的原生请求字段 */
interface RequestLike {
  url: string;
  headers?: Record<string, string>;
  useCookies?: boolean;
}

/** 固定匿名会话 Cookie 值 */
const COOKIE_VALUE = "test-anonymous-cookie-value-0123456789abcdef";

/**
 * 按请求地址返回固定响应
 * @param handler - 根据请求返回响应体与可选响应头
 */
const routeRequests = (
  handler: (
    request: RequestLike,
    url: URL,
  ) => {
    body: unknown;
    headers?: Record<string, string>;
    status?: number;
  },
): void => {
  requestMock.mockImplementation(async (request: RequestLike) => {
    const url = new URL(request.url);
    const response = handler(request, url);
    return {
      status: response.status ?? 200,
      headers: response.headers ?? {},
      body: typeof response.body === "string" ? response.body : JSON.stringify(response.body),
    };
  });
};

describe("酷我官方匿名网页接口", () => {
  beforeEach(() => {
    resetKuwoWebCookie();
  });

  it("由匿名 Cookie 生成官方格式 Secret", () => {
    const secret = computeKuwoSecret(COOKIE_VALUE);
    expect(secret).toMatch(/^[0-9a-f]+$/);
    expect(secret).toHaveLength(COOKIE_VALUE.length * 2 + 8);
    expect(computeKuwoSecret("")).toBeNull();
  });

  it("先访问官方首页取得 Cookie，再携带签名请求数据", async () => {
    routeRequests((_request, url) => {
      if (url.pathname === "/") {
        return {
          body: "<html></html>",
          headers: { "Set-Cookie": `${KUWO_ANON_COOKIE_NAME}=${COOKIE_VALUE}; Path=/` },
        };
      }
      return {
        body: {
          code: 200,
          data: {
            rid: 118990,
            name: "晴天",
            artist: "周杰伦",
            artistid: 336,
            album: "叶惠美",
            albumid: 14466,
            albumpic: "https://img2.kuwo.cn/star/albumcover/500/19/25/123.jpg",
            duration: 269,
            payInfo: { feeType: "free" },
          },
        },
      };
    });

    const response = await webGet("/api/www/music/musicInfo", { mid: "118990" });
    expect(response.status).toBe(200);
    expect(response.body.code).toBe(200);
    const [homeRequest, apiRequest] = requestMock.mock.calls.map(
      ([request]) => request as RequestLike,
    );
    expect(homeRequest.url).toBe("https://www.kuwo.cn/");
    expect(homeRequest.useCookies).toBe(true);
    const url = new URL(apiRequest.url);
    expect(url.pathname).toBe("/api/www/music/musicInfo");
    expect(url.searchParams.get("mid")).toBe("118990");
    expect(url.searchParams.get("httpsStatus")).toBe("1");
    expect(url.searchParams.get("plat")).toBe("web_www");
    expect(url.searchParams.get("from")).toBe("");
    expect(apiRequest.headers?.["Cookie"]).toBe(`${KUWO_ANON_COOKIE_NAME}=${COOKIE_VALUE}`);
    expect(apiRequest.headers?.["Secret"]).toMatch(/^[0-9a-f]+$/);
    expect(apiRequest.headers?.["Referer"]).toBe("https://www.kuwo.cn/");
    expect(apiRequest.headers?.["User-Agent"]).toBe(KUWO_WEB_UA);
    expect(apiRequest.useCookies).toBe(true);
  });

  it("官方业务失败转为平台错误且不泄露匿名会话", async () => {
    routeRequests((_request, url) => {
      if (url.pathname === "/") {
        return {
          body: "<html></html>",
          headers: { "set-cookie": `${KUWO_ANON_COOKIE_NAME}=${COOKIE_VALUE}; Path=/` },
        };
      }
      return { body: { code: 403, msg: "签名错误" } };
    });
    const error = await webGet("/api/www/artist/artistInfo").catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(PlatformRequestError);
    const requestError = error as PlatformRequestError;
    expect(requestError.message).toBe("签名错误");
    expect(requestError.body).toEqual({ code: 403 });
    expect(JSON.stringify(requestError.body)).not.toContain(COOKIE_VALUE);
  });

  it("注册统一入口并把官方歌曲映射为标准 Track", async () => {
    routeRequests((_request, url) => {
      if (url.pathname === "/") {
        return {
          body: "<html></html>",
          headers: { "set-cookie": `${KUWO_ANON_COOKIE_NAME}=${COOKIE_VALUE}; Path=/` },
        };
      }
      return {
        body: {
          code: 200,
          data: {
            rid: 118990,
            name: "晴天",
            artist: "周杰伦",
            artistid: 336,
            album: "叶惠美",
            albumid: 14466,
            albumpic: "https://img2.kuwo.cn/star/albumcover/500/19/25/123.jpg",
            duration: 269,
            payInfo: { feeType: "free" },
          },
        },
      };
    });
    const response = await callKuwo("song_detail", { rid: "118990" });
    const tracks = response.body.tracks as Array<Record<string, unknown>>;
    expect(tracks).toHaveLength(1);
    expect(tracks[0]?.title).toBe("晴天");
    expect(tracks[0]?.artists).toEqual([{ id: "336", name: "周杰伦" }]);
    expect(tracks[0]?.duration).toBe(269000);
  });

  it("未支持的推荐场景返回 501 能力错误", async () => {
    for (const scene of ["daily", "personalFm", "heart", "listen"]) {
      await expect(callKuwo("recommend", { scene })).rejects.toMatchObject({
        status: 501,
      });
    }
  });

  it("规范接口名与官方接口名映射到同一实现", async () => {
    await expect(callKuwo("songDetail", {})).rejects.toThrow(/rid/);
    await expect(callKuwo("album", {})).rejects.toThrow(/albumId/);
    await expect(callKuwo("artist", {})).rejects.toThrow(/artistId/);
    await expect(callKuwo("playlist", {})).rejects.toThrow(/pid/);
    await expect(callKuwo("comment", {})).rejects.toThrow(/rid/);
    await expect(callKuwo("songUrl", {})).resolves.toMatchObject({
      body: { code: 400 },
    });
    await expect(callKuwo("cover", {})).rejects.toMatchObject({
      message: expect.stringContaining("rid") as unknown,
    });
  });
});
