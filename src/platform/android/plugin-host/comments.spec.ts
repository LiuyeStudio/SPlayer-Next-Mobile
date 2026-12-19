import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CommentSource, MusicCommentQuery } from "@shared/types/comment";
import type { Track } from "@shared/types/player";

const mocks = vi.hoisted(() => ({
  listPlugins: vi.fn(),
  getPluginRuntime: vi.fn(),
  callOn: vi.fn(),
  searchPluginSource: vi.fn(),
}));

vi.mock("./registry", () => ({
  listPlugins: mocks.listPlugins,
  getPluginRuntime: mocks.getPluginRuntime,
}));
vi.mock("./runtime", () => ({ callOn: mocks.callOn }));
vi.mock("./search", () => ({ searchPluginSource: mocks.searchPluginSource }));

import {
  fetchPluginComments,
  getPluginCommentSources,
  normalizePluginCommentPage,
  platformForPluginSource,
  resolveCommentPlatform,
} from "./comments";

const readyRuntime = (overrides: Record<string, unknown> = {}) => ({
  manifest: { id: "comments-plugin" },
  enabled: true,
  status: {
    state: "ready",
    sources: { qq: { name: "QQ 插件源", actions: ["musicSearch", "musicComment"] } },
    onlineCapabilities: [{ platform: "qqmusic", features: ["comments"] }],
  },
  ...overrides,
});

const track = (overrides: Partial<Track> = {}): Track => ({
  id: "song-mid",
  source: "qqmusic",
  title: "晴天",
  artists: [{ name: "周杰伦" }],
  album: { name: "叶惠美" },
  duration: 269000,
  ...overrides,
});

const pluginSource: CommentSource = {
  id: "plugin:comments-plugin:qq",
  name: "QQ 插件源",
  kind: "plugin",
  platform: "qqmusic",
  pluginId: "comments-plugin",
  pluginSource: "qq",
};

const query = (overrides: Partial<MusicCommentQuery> = {}): MusicCommentQuery => ({
  sourceId: pluginSource.id,
  track: track(),
  type: "hot",
  page: 1,
  limit: 20,
  ...overrides,
});

beforeEach(() => {
  vi.clearAllMocks();
  mocks.listPlugins.mockReturnValue([
    { manifest: { id: "comments-plugin" }, enabled: true, status: { state: "ready" } },
  ]);
  mocks.getPluginRuntime.mockReturnValue(readyRuntime());
  mocks.callOn.mockResolvedValue({
    list: [{ id: "1", userName: "听友", text: "好听" }],
    total: 1,
  });
});

describe("插件评论来源", () => {
  it("仅登记同时声明 comments 且实现 musicComment 的已就绪来源", () => {
    expect(platformForPluginSource("TX")).toBe("qqmusic");
    expect(getPluginCommentSources()).toEqual([pluginSource]);

    mocks.getPluginRuntime.mockReturnValue(
      readyRuntime({
        status: {
          state: "ready",
          sources: { qq: { name: "QQ", actions: ["musicSearch"] } },
          onlineCapabilities: [{ platform: "qqmusic", features: ["comments"] }],
        },
      }),
    );
    expect(getPluginCommentSources()).toEqual([]);

    mocks.getPluginRuntime.mockReturnValue(
      readyRuntime({
        status: {
          state: "ready",
          sources: { qq: { name: "QQ", actions: ["musicComment"] } },
          onlineCapabilities: [{ platform: "qqmusic", features: ["search"] }],
        },
      }),
    );
    expect(getPluginCommentSources()).toEqual([]);
  });

  it("未启用或未就绪的插件即使有声明也不出现在来源中", () => {
    mocks.getPluginRuntime.mockReturnValue(readyRuntime({ enabled: false }));
    expect(getPluginCommentSources()).toEqual([]);
    mocks.getPluginRuntime.mockReturnValue(readyRuntime({ status: { state: "loading" } }));
    expect(getPluginCommentSources()).toEqual([]);
  });

  it("从平台曲目和插件音源键推导评论平台", () => {
    expect(resolveCommentPlatform(track({ source: "kugou" }))).toBe("kugou");
    expect(
      resolveCommentPlatform(
        track({
          source: "plugin",
          plugin: { pluginId: "a", source: "tx", musicInfo: { id: "1", name: "晴天" } },
        }),
      ),
    ).toBe("qqmusic");
    expect(resolveCommentPlatform(track({ source: "local" }))).toBeNull();
  });
});

describe("插件评论结果规整", () => {
  it("接受 data 包装并保留合法的可选字段", () => {
    const page = normalizePluginCommentPage(
      {
        data: {
          list: [
            {
              id: "100",
              userName: "听友",
              text: "  好听  ",
              time: 1700000000000,
              likedCount: 12.8,
              images: ["https://example.test/a.jpg", null],
              reply: [{ id: 101, userName: "另一位", text: "同感" }],
              replyTotal: 1,
            },
          ],
          total: 36,
          nextCursor: "cursor-2",
        },
      },
      2,
      20,
    );
    expect(page).toEqual({
      list: [
        {
          id: "100",
          userName: "听友",
          text: "好听",
          time: 1700000000000,
          likedCount: 12,
          images: ["https://example.test/a.jpg"],
          reply: [{ id: "101", userName: "另一位", text: "同感" }],
          replyTotal: 1,
        },
      ],
      total: 36,
      page: 2,
      limit: 20,
      nextCursor: "cursor-2",
    });
  });

  it("限制条目、回复与文本大小并修正过小的 total", () => {
    const list = Array.from({ length: 80 }, (_, index) => ({
      id: String(index),
      userName: "u",
      text: "x".repeat(5000),
      reply: Array.from({ length: 30 }, (__, replyIndex) => ({
        id: `r-${index}-${replyIndex}`,
        text: "回复",
        reply: [{ id: "nested", text: "更深回复" }],
      })),
    }));
    const page = normalizePluginCommentPage({ list, total: 0 }, 2, 50);
    expect(page.list).toHaveLength(50);
    expect(page.list[0].text).toHaveLength(4000);
    expect(page.list[0].reply).toHaveLength(20);
    expect(page.list[0].reply?.[0].reply).toEqual([
      { id: "nested", userName: "未知用户", text: "更深回复" },
    ]);
    expect(page.list[0].reply?.[0].reply?.[0].reply).toBeUndefined();
    expect(page.total).toBe(100);
  });

  it("拒绝缺少列表或条目结构全部无效的返回值", () => {
    expect(() => normalizePluginCommentPage({ total: 0 }, 1, 20)).toThrow("缺少列表");
    expect(() => normalizePluginCommentPage({ list: [{ content: "只有正文" }] }, 1, 20)).toThrow(
      "格式无效",
    );
  });
});

describe("插件评论查询路由", () => {
  it("同插件同音源的曲目直接携带原候选调用 musicComment", async () => {
    const musicInfo = { id: "inner-id", name: "晴天", singer: "周杰伦", custom: "保留" };
    await fetchPluginComments(
      query({
        track: track({
          source: "plugin",
          plugin: { pluginId: "comments-plugin", source: "qq", musicInfo },
        }),
        type: "new",
        page: 99999,
        limit: 500,
      }),
      pluginSource,
    );
    expect(mocks.searchPluginSource).not.toHaveBeenCalled();
    expect(mocks.callOn).toHaveBeenCalledWith(readyRuntime(), "musicComment", {
      source: "qq",
      musicInfo,
      type: "new",
      page: 1000,
      limit: 50,
    });
  });

  it("同平台标准曲目可构造候选且平台不一致时拒绝调用", async () => {
    await fetchPluginComments(query(), pluginSource);
    expect(mocks.callOn).toHaveBeenCalledWith(
      readyRuntime(),
      "musicComment",
      expect.objectContaining({
        source: "qq",
        musicInfo: expect.objectContaining({ id: "song-mid", name: "晴天", singer: "周杰伦" }),
      }),
    );
    mocks.callOn.mockClear();
    await expect(
      fetchPluginComments(query({ track: track({ source: "netease" }) }), pluginSource),
    ).rejects.toThrow("不支持当前曲目平台");
    expect(mocks.callOn).not.toHaveBeenCalled();
  });

  it("其它源的插件曲目先搜索，匹配标题、歌手与时长后调用评论", async () => {
    mocks.searchPluginSource.mockResolvedValue({
      items: [
        track({
          id: "wrong",
          plugin: {
            pluginId: "other",
            source: "tx",
            musicInfo: { id: "wrong", name: "晴天", singer: "别人", durationMs: 269000 },
          },
        }),
        track({
          id: "same",
          plugin: {
            pluginId: "other",
            source: "tx",
            musicInfo: { id: "same", name: "晴天", singer: "周杰伦", durationMs: 270000 },
          },
        }),
      ],
    });
    const other = track({
      source: "plugin",
      plugin: { pluginId: "other", source: "tx", musicInfo: { id: "origin", name: "晴天" } },
    });
    await fetchPluginComments(query({ track: other }), pluginSource);
    expect(mocks.searchPluginSource).toHaveBeenCalledWith(readyRuntime(), {
      pluginId: "comments-plugin",
      source: "qq",
      keyword: "晴天 周杰伦",
      page: 1,
      limit: 20,
    });
    expect(mocks.callOn).toHaveBeenCalledWith(
      readyRuntime(),
      "musicComment",
      expect.objectContaining({ musicInfo: expect.objectContaining({ id: "same" }) }),
    );
  });

  it("插件不再就绪、未声明 comments 或未实现动作时不调用处理器", async () => {
    mocks.getPluginRuntime.mockReturnValue(undefined);
    await expect(fetchPluginComments(query(), pluginSource)).rejects.toThrow("尚未就绪");

    mocks.getPluginRuntime.mockReturnValue(
      readyRuntime({
        status: {
          state: "ready",
          sources: { qq: { name: "QQ", actions: ["musicComment"] } },
          onlineCapabilities: [],
        },
      }),
    );
    await expect(fetchPluginComments(query(), pluginSource)).rejects.toThrow("未声明");

    mocks.getPluginRuntime.mockReturnValue(
      readyRuntime({
        status: {
          state: "ready",
          sources: { qq: { name: "QQ", actions: ["musicSearch"] } },
          onlineCapabilities: [{ platform: "qqmusic", features: ["comments"] }],
        },
      }),
    );
    await expect(fetchPluginComments(query(), pluginSource)).rejects.toThrow("未实现");
    expect(mocks.callOn).not.toHaveBeenCalled();
  });
});
