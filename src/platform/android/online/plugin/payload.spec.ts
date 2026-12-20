import { describe, expect, it } from "vitest";
import { hasPlayableUrl, sanitizePluginPayload } from "./payload";

describe("插件响应地址清洗", () => {
  it("普通能力会剔除危险地址，并把可升级的 HTTP 地址升为 HTTPS", () => {
    expect(
      sanitizePluginPayload(
        {
          code: 200,
          data: [
            {
              name: "歌曲",
              cover: "http://cdn.example.com/cover.jpg",
              href: "javascript:alert(1)",
              url: "file:///data/secret",
              link: "https://example.com/song?id=1",
            },
          ],
        },
        "search",
      ),
    ).toEqual({
      code: 200,
      data: [
        {
          name: "歌曲",
          cover: "https://cdn.example.com/cover.jpg",
          link: "https://example.com/song?id=1",
        },
      ],
    });
  });

  it("songUrl 不升级 HTTP，并删除内网、本地协议和嵌套数组里的非法地址", () => {
    expect(
      sanitizePluginPayload(
        {
          code: 200,
          data: {
            url: "http://cdn.example.com/a.mp3",
            backup_url: ["https://127.0.0.1/a.mp3", "https://cdn.example.com/b.mp3"],
            message: "javascript:alert(1)",
          },
        },
        "songUrl",
      ),
    ).toEqual({
      code: 200,
      data: {
        backup_url: ["https://cdn.example.com/b.mp3"],
      },
    });
  });

  it("只把播放地址字段里的合法 HTTPS 值视为可播放地址", () => {
    expect(
      hasPlayableUrl({
        code: 200,
        data: [{ url: "https://cdn.example.com/a.mp3" }],
      }),
    ).toBe(true);
    expect(
      hasPlayableUrl({
        code: 200,
        data: { backup_url: ["https://cdn.example.com/a.mp3"] },
      }),
    ).toBe(true);
    expect(hasPlayableUrl("https://cdn.example.com/a.mp3")).toBe(true);
    expect(
      hasPlayableUrl({
        code: 200,
        data: { cover: "https://cdn.example.com/cover.jpg", title: "https://example.com/name" },
      }),
    ).toBe(false);
    expect(
      hasPlayableUrl({
        code: 200,
        data: { url: "http://cdn.example.com/a.mp3" },
      }),
    ).toBe(false);
    expect(
      hasPlayableUrl({
        code: 200,
        data: { url: "https://10.0.0.1/a.mp3" },
      }),
    ).toBe(false);
  });
});
