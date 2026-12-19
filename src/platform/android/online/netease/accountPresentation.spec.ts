import { describe, expect, it } from "vitest";
import { resolveAccountPresentation } from "./accountPresentation";

describe("账号界面呈现策略", () => {
  it("网易云已登录仍按游客呈现并抑制登录权益与引导卡片", () => {
    expect(resolveAccountPresentation({ platform: "netease", authenticated: true })).toEqual({
      presentation: "guest",
      suppressUpsellCards: true,
    });
  });

  it("网易云未登录保持普通游客呈现，不额外抑制正常引导", () => {
    expect(resolveAccountPresentation({ platform: "netease", authenticated: false })).toEqual({
      presentation: "guest",
      suppressUpsellCards: false,
    });
  });

  it("其他平台已登录保留正常账号呈现且不抑制权益卡片", () => {
    expect(resolveAccountPresentation({ platform: "qqmusic", authenticated: true })).toEqual({
      presentation: "authenticated",
      suppressUpsellCards: false,
    });
    expect(resolveAccountPresentation({ platform: "kugou", authenticated: true })).toEqual({
      presentation: "authenticated",
      suppressUpsellCards: false,
    });
  });

  it("其他平台未登录按游客呈现但允许正常的登录引导", () => {
    expect(resolveAccountPresentation({ platform: "qqmusic", authenticated: false })).toEqual({
      presentation: "guest",
      suppressUpsellCards: false,
    });
    expect(resolveAccountPresentation({ platform: "kugou", authenticated: false })).toEqual({
      presentation: "guest",
      suppressUpsellCards: false,
    });
  });
});
