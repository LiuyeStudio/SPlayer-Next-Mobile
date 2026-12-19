import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CommentSource, MusicCommentQuery } from "@shared/types/comment";
import type { Track } from "@shared/types/player";

const mocks = vi.hoisted(() => ({
  getPluginCommentSources: vi.fn(),
  fetchPluginComments: vi.fn(),
  fetchNeteaseComments: vi.fn(),
}));

vi.mock("@/i18n", () => ({
  default: { global: { t: (key: string) => key } },
}));
vi.mock("@/platform/android/plugin-host/comments", () => ({
  getPluginCommentSources: mocks.getPluginCommentSources,
  fetchPluginComments: mocks.fetchPluginComments,
  resolveCommentPlatform: (track: Track) =>
    ["netease", "qqmusic", "kugou", "kuwo", "migu"].includes(track.source) ? track.source : null,
}));
vi.mock("./netease", () => ({ fetchNeteaseComments: mocks.fetchNeteaseComments }));

import { createCommentsApi, listCommentSources } from "./index";

const track = (source: Track["source"]): Track => ({
  id: "song-1",
  source,
  title: "晴天",
  artists: [{ name: "周杰伦" }],
  album: { name: "叶惠美" },
  duration: 269000,
});

const query = (sourceId: string, platform: Track["source"]): MusicCommentQuery => ({
  sourceId,
  track: track(platform),
  type: "hot",
  page: 1,
  limit: 20,
});

const pluginSource = (platform: CommentSource["platform"]): CommentSource => ({
  id: `plugin:comments-plugin:${platform}`,
  name: "插件评论源",
  kind: "plugin",
  platform,
  pluginId: "comments-plugin",
  pluginSource: String(platform),
});

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getPluginCommentSources.mockReturnValue([]);
  mocks.fetchPluginComments.mockResolvedValue({ list: [], total: 0, page: 1, limit: 20 });
  mocks.fetchNeteaseComments.mockResolvedValue({ list: [], total: 0, page: 1, limit: 20 });
});

describe("Android 评论来源路由", () => {
  it("实时合并网易云内置源和插件可执行来源", () => {
    mocks.getPluginCommentSources.mockReturnValue([pluginSource("qqmusic")]);
    expect(listCommentSources().map((source) => source.id)).toEqual([
      "builtin:netease",
      "plugin:comments-plugin:qqmusic",
    ]);
  });

  it("QQ 音乐、酷狗等非网易云平台没有对应插件时明确拒绝且不转搜网易云", async () => {
    const api = createCommentsApi();
    for (const platform of ["qqmusic", "kugou", "migu"] as const) {
      await expect(api.get(query("builtin:netease", platform))).resolves.toEqual({
        ok: false,
        error: "comments.unsupported",
      });
    }
    expect(mocks.fetchNeteaseComments).not.toHaveBeenCalled();
    expect(mocks.fetchPluginComments).not.toHaveBeenCalled();
  });

  it("网易云曲目只进入内置网易云通道", async () => {
    mocks.getPluginCommentSources.mockReturnValue([pluginSource("netease")]);
    const api = createCommentsApi();
    await expect(api.get(query("builtin:netease", "netease"))).resolves.toMatchObject({ ok: true });
    expect(mocks.fetchNeteaseComments).toHaveBeenCalledWith(
      expect.objectContaining({ source: "netease" }),
      expect.objectContaining({ page: 1 }),
    );
    expect(mocks.fetchPluginComments).not.toHaveBeenCalled();
  });

  it.each(["qqmusic", "kugou", "migu"] as const)(
    "%s 曲目选择其插件评论源时交给插件执行器",
    async (platform) => {
      const source = pluginSource(platform);
      mocks.getPluginCommentSources.mockReturnValue([source]);
      const api = createCommentsApi();
      const request = query(source.id, platform);
      await expect(api.get(request)).resolves.toMatchObject({ ok: true });
      expect(mocks.fetchPluginComments).toHaveBeenCalledWith(request, source);
      expect(mocks.fetchNeteaseComments).not.toHaveBeenCalled();
    },
  );

  it("未实时登记或与曲目平台不一致的来源不会触发任何请求", async () => {
    mocks.getPluginCommentSources.mockReturnValue([pluginSource("kugou")]);
    const api = createCommentsApi();
    await expect(api.get(query("plugin:removed:qq", "qqmusic"))).resolves.toMatchObject({
      ok: false,
    });
    await expect(api.get(query("plugin:comments-plugin:kugou", "qqmusic"))).resolves.toEqual({
      ok: false,
      error: "comments.unsupported",
    });
    expect(mocks.fetchPluginComments).not.toHaveBeenCalled();
    expect(mocks.fetchNeteaseComments).not.toHaveBeenCalled();
  });
});
