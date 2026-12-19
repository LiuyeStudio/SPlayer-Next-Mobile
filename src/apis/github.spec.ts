import { afterEach, describe, expect, it, vi } from "vitest";
import { getLatestRelease, getLatestReleaseDetail } from "./github";

const REPO = "https://github.com/LiuyeStudio/SPlayer-Next-Mobile";

const reply = (status: number, body: unknown): Response =>
  ({
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  }) as Response;

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("getLatestRelease", () => {
  it("优先使用 releases/latest", async () => {
    const fetchMock = vi.fn(async (_url: string) =>
      reply(200, { tag_name: "v1.3.0", html_url: "u" }),
    );
    vi.stubGlobal("fetch", fetchMock);
    await expect(getLatestRelease(REPO)).resolves.toEqual({ version: "1.3.0", url: "u" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0][0])).toBe(
      "https://api.github.com/repos/LiuyeStudio/SPlayer-Next-Mobile/releases/latest",
    );
  });

  it("latest 404 时从发布列表挑最高版本", async () => {
    const fetchMock = vi.fn(async (url: string) =>
      String(url).endsWith("/releases/latest")
        ? reply(404, { message: "Not Found" })
        : reply(200, [
            { tag_name: "v1.2.10", html_url: "a" },
            { tag_name: "v1.2.9", html_url: "b" },
            { tag_name: "v1.2.9-beta.1", html_url: "c" },
          ]),
    );
    vi.stubGlobal("fetch", fetchMock);
    await expect(getLatestRelease(REPO)).resolves.toEqual({ version: "1.2.10", url: "a" });
  });

  it("网络失败返回 null", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("boom");
      }),
    );
    await expect(getLatestRelease(REPO)).resolves.toBeNull();
  });
});

describe("getLatestReleaseDetail", () => {
  it("带上更新说明、发布时间与安装包附件", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        reply(200, {
          tag_name: "v1.3.0",
          html_url: "u",
          body: "## 中文",
          published_at: "2026-12-12T07:10:18Z",
          assets: [
            {
              name: "SPlayer-Next-1.3.0-arm64-v8a.apk",
              browser_download_url: "https://github.com/a.apk",
              size: 123,
              digest: `sha256:${"A".repeat(64)}`,
            },
            { name: "checksums.txt" },
          ],
        }),
      ),
    );
    await expect(getLatestReleaseDetail(REPO)).resolves.toEqual({
      version: "1.3.0",
      url: "u",
      notes: "## 中文",
      publishedAt: "2026-12-12T07:10:18Z",
      assets: [
        {
          name: "SPlayer-Next-1.3.0-arm64-v8a.apk",
          url: "https://github.com/a.apk",
          size: 123,
          digest: `sha256:${"a".repeat(64)}`,
        },
      ],
    });
  });

  it("缺少说明、发布时间与附件时回落空值", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => reply(200, { tag_name: "v1.3.0", html_url: "u" })),
    );
    await expect(getLatestReleaseDetail(REPO)).resolves.toEqual({
      version: "1.3.0",
      url: "u",
      notes: "",
      publishedAt: "",
      assets: [],
    });
  });

  it("发布元数据只信 GitHub 原始 HTTPS，不接受镜像提供的版本或摘要", async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (String(url).startsWith("https://ghfast.top/")) {
        return reply(200, {
          tag_name: "v9.9.9",
          html_url: "https://evil.example",
          assets: [
            {
              name: "SPlayer-Next-9.9.9-arm64-v8a.apk",
              browser_download_url: "https://evil.example/app.apk",
              size: 1,
              digest: `sha256:${"0".repeat(64)}`,
            },
          ],
        });
      }
      return reply(502, { message: "Bad Gateway" });
    });
    vi.stubGlobal("fetch", fetchMock);
    await expect(getLatestReleaseDetail(REPO, ["https://ghfast.top"])).resolves.toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(
      fetchMock.mock.calls.every(([url]) =>
        String(url).startsWith(
          "https://api.github.com/repos/LiuyeStudio/SPlayer-Next-Mobile/releases",
        ),
      ),
    ).toBe(true);
  });

  it("缺失或非法摘要与大小按不可用保留，交给下载链拒绝", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        reply(200, {
          tag_name: "v1.3.0",
          html_url: "u",
          assets: [
            {
              name: "a.apk",
              browser_download_url: "https://github.com/a.apk",
              size: -1,
              digest: "md5:abc",
            },
            { name: "b.apk", browser_download_url: "https://github.com/b.apk", size: 1.5 },
          ],
        }),
      ),
    );
    await expect(getLatestReleaseDetail(REPO)).resolves.toMatchObject({
      assets: [
        { name: "a.apk", size: 0, digest: "" },
        { name: "b.apk", size: 0, digest: "" },
      ],
    });
  });

  it("网络失败返回 null", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("boom");
      }),
    );
    await expect(getLatestReleaseDetail(REPO)).resolves.toBeNull();
  });
});
