import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PluginInfo, PluginStatus } from "@shared/types/plugin";
import type { OnlineFeature, PluginOnlineCapability } from "@shared/types/online";
import type { Platform } from "@shared/types/platform";

type RuntimeLike = {
  enabled: boolean;
  status: { state: string; onlineCapabilities?: PluginOnlineCapability[] };
};
type StatusListener = (info: PluginInfo) => void;

const mocks = vi.hoisted(() => ({
  request: vi.fn(),
  listPlugins: vi.fn(),
  getPluginRuntime: vi.fn(),
  statusListeners: new Set<StatusListener>(),
  onPluginStatus: vi.fn((listener: StatusListener) => {
    mocks.statusListeners.add(listener);
    return () => {
      mocks.statusListeners.delete(listener);
    };
  }),
}));

vi.mock("../plugins/http", () => ({ httpPlugin: { request: mocks.request } }));
vi.mock("./registry", () => ({
  listPlugins: mocks.listPlugins,
  getPluginRuntime: mocks.getPluginRuntime,
  onPluginStatus: mocks.onPluginStatus,
}));

import { loadScript } from "./manifest";
import { fetchScript, hostRequest } from "./net";
import {
  isOnlineFeature,
  mergeOnlineCapabilities,
  normalizeOnlineCapabilities,
} from "./online-capability";
import {
  getDeclaredPluginOnlineProviders,
  onDeclaredPluginOnlineProvidersChange,
  supportsDeclaredPluginCapability,
} from "./onlineCapabilities";

/**
 * 构造最小插件信息用于查询测试
 * @param id - 插件 id
 * @param enabled - 是否启用
 * @param state - 状态
 * @param capabilities - 状态里的在线能力声明
 * @returns 伪造的插件信息
 */
const pluginInfo = (
  id: string,
  enabled: boolean,
  state: PluginStatus["state"],
  capabilities?: PluginOnlineCapability[],
): PluginInfo =>
  ({
    manifest: {
      id,
      name: id,
      version: "1.0.0",
      grant: [],
      apiLevel: 1,
      hash: "hash",
      installedAt: 0,
      fileName: `${id}.js`,
    },
    permissions: {},
    enabled,
    status: state === "ready" ? { state, onlineCapabilities: capabilities ?? [] } : { state },
    updateInfo: null,
    settingsValues: {},
    kind: "unknown",
    kinds: [],
  }) as unknown as PluginInfo;

/**
 * 触发注册表状态广播
 */
const emitStatus = (): void => {
  for (const listener of [...mocks.statusListeners]) listener({} as PluginInfo);
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.listPlugins.mockReturnValue([]);
  mocks.getPluginRuntime.mockReturnValue(undefined);
});

describe("normalizeOnlineCapabilities", () => {
  it("非数组与原始值一律返回空数组", () => {
    expect(normalizeOnlineCapabilities(undefined)).toEqual([]);
    expect(normalizeOnlineCapabilities(null)).toEqual([]);
    expect(normalizeOnlineCapabilities("qqmusic:search")).toEqual([]);
    expect(normalizeOnlineCapabilities({ platform: "qqmusic", features: ["search"] })).toEqual([]);
  });

  it("丢弃非法平台与非法功能，合并重复平台并去重，按平台固定顺序输出", () => {
    const normalized = normalizeOnlineCapabilities([
      { platform: "kugou", features: ["songUrl", "search", "search", "bogus", 42, null] },
      { platform: "qqmusic", features: ["lyrics"] },
      { platform: "kugou", features: ["lyrics"] },
      { platform: "unknown", features: ["search"] },
      { platform: 123, features: ["search"] },
      { platform: "netease", features: [] },
      { platform: "netease", features: ["bogus"] },
      { platform: "migu", features: "search" },
      null,
      "qqmusic",
      ["qqmusic"],
    ]);
    expect(normalized).toEqual([
      { platform: "qqmusic", features: ["lyrics"] },
      { platform: "kugou", features: ["songUrl", "search", "lyrics"] },
    ]);
  });

  it("忽略原型链上的平台名，不把继承属性当成平台", () => {
    expect(normalizeOnlineCapabilities([{ platform: "toString", features: ["search"] }])).toEqual(
      [],
    );
    expect(normalizeOnlineCapabilities([{ platform: "__proto__", features: ["search"] }])).toEqual(
      [],
    );
  });

  it("限制条目数与单个平台功能数，超出上限的声明被丢弃", () => {
    const invalidEntries = Array.from({ length: 64 }, (_, index) => ({
      platform: "bogus",
      features: [`f${index}`],
    }));
    expect(
      normalizeOnlineCapabilities([
        ...invalidEntries,
        { platform: "qqmusic", features: ["search"] },
      ]),
    ).toEqual([]);

    const invalidFeatures = Array.from({ length: 64 }, (_, index) => `f${index}`);
    expect(
      normalizeOnlineCapabilities([
        { platform: "qqmusic", features: [...invalidFeatures, "search"] },
      ]),
    ).toEqual([]);
  });

  it("mergeOnlineCapabilities 对同一平台取并集，非法输入不污染结果", () => {
    const staticCaps: PluginOnlineCapability[] = [{ platform: "qqmusic", features: ["search"] }];
    const runtimeCaps = [
      { platform: "qqmusic", features: ["songUrl", "search"] },
      { platform: "kugou", features: ["lyrics", "nope"] },
    ];
    const merged = mergeOnlineCapabilities(staticCaps, runtimeCaps, "junk", undefined);
    expect(merged).toEqual([
      { platform: "qqmusic", features: ["search", "songUrl"] },
      { platform: "kugou", features: ["lyrics"] },
    ]);
    // 不改写调用方持有的数组
    expect(staticCaps).toEqual([{ platform: "qqmusic", features: ["search"] }]);
    expect(runtimeCaps[0].features).toEqual(["songUrl", "search"]);
    expect(mergeOnlineCapabilities()).toEqual([]);
  });

  it("isOnlineFeature 只接受已知功能名", () => {
    const features: readonly string[] = [
      "search",
      "songUrl",
      "songDetail",
      "lyrics",
      "comments",
      "cover",
      "album",
      "artist",
      "playlist",
      "recommend",
      "user",
    ];
    for (const feature of features) expect(isOnlineFeature(feature)).toBe(true);
    expect(isOnlineFeature("SEARCH")).toBe(false);
    expect(isOnlineFeature("search ")).toBe(false);
    expect(isOnlineFeature(undefined)).toBe(false);
    expect(isOnlineFeature(1)).toBe(false);
  });
});

describe("loadScript 静态声明", () => {
  it("同时声明 platforms 与 capabilities 时生成并集声明，忽略非法项并去重", async () => {
    const script = [
      "/**",
      " * @id static-online",
      " * @name Static Online",
      " * @version 1.0.0",
      " * @platforms qqmusic, kugou bogus,qqmusic",
      " * @capabilities search, songUrl search, bogus",
      " */",
      "splayer.register({});",
    ].join("\n");
    const { manifest } = await loadScript(script);
    expect(manifest.onlineCapabilities).toEqual([
      { platform: "qqmusic", features: ["search", "songUrl"] },
      { platform: "kugou", features: ["search", "songUrl"] },
    ]);
  });

  it("缺少任一字段时不产生声明", async () => {
    const onlyPlatforms = await loadScript(
      "/**\n * @name Only Platforms\n * @platforms qqmusic\n */\n",
    );
    expect(onlyPlatforms.manifest.onlineCapabilities).toBeUndefined();
    const onlyCapabilities = await loadScript(
      "/**\n * @name Only Capabilities\n * @capabilities search,songUrl\n */\n",
    );
    expect(onlyCapabilities.manifest.onlineCapabilities).toBeUndefined();
    const neither = await loadScript("/**\n * @name Neither\n */\n");
    expect(neither.manifest.onlineCapabilities).toBeUndefined();
  });

  it("全部非法或全部为未知功能时不产生声明", async () => {
    const invalidPlatform = await loadScript(
      "/**\n * @name Bad Platform\n * @platforms bogus\n * @capabilities search\n */\n",
    );
    expect(invalidPlatform.manifest.onlineCapabilities).toBeUndefined();
    const invalidFeature = await loadScript(
      "/**\n * @name Bad Feature\n * @platforms qqmusic\n * @capabilities bogus,musicUrl\n */\n",
    );
    expect(invalidFeature.manifest.onlineCapabilities).toBeUndefined();
  });

  it("不按名称或来源推断声明", async () => {
    const { manifest } = await loadScript(
      "/**\n * @id qqmusic-search-provider\n * @name QQ Music Search\n * @description musicUrl musicSearch\n */\nsplayer.register({});",
    );
    expect(manifest.onlineCapabilities).toBeUndefined();
  });
});

describe("插件网络隔离", () => {
  it("hostRequest 不携带宿主 cookie，并剥离响应中的 Set-Cookie", async () => {
    const responseHeaders = {
      "Content-Type": "application/json",
      "Set-Cookie": "sid=host-secret; Path=/",
      "set-cookie2": "legacy=secret",
      "X-Trace": "ok",
    };
    mocks.request.mockResolvedValue({ status: 200, headers: responseHeaders, body: "{}" });
    const result = await hostRequest("https://api.example.com/song", {
      method: "POST",
      headers: { "X-Plugin": "1" },
      body: "payload",
      timeout: 5_000,
    });
    expect(mocks.request).toHaveBeenCalledWith({
      url: "https://api.example.com/song",
      method: "POST",
      headers: { "X-Plugin": "1" },
      body: "payload",
      timeoutMs: 5_000,
      useCookies: false,
    });
    expect(result.headers).toEqual({ "Content-Type": "application/json", "X-Trace": "ok" });
    expect(result.status).toBe(200);
    expect(result.body).toBe("{}");
    // 原生返回的头对象不被改写
    expect(responseHeaders["Set-Cookie"]).toBe("sid=host-secret; Path=/");
  });

  it("hostRequest 的 json 解析不影响响应头剥离", async () => {
    mocks.request.mockResolvedValue({
      status: 200,
      headers: { "content-type": "application/json", "SET-COOKIE": "sid=secret" },
      body: JSON.stringify({ ok: true }),
    });
    const result = await hostRequest("https://api.example.com/song", { responseType: "json" });
    expect(result.headers).toEqual({ "content-type": "application/json" });
    expect(result.body).toEqual({ ok: true });
  });

  it("fetchScript 拉取脚本同样关闭 cookie", async () => {
    mocks.request.mockResolvedValue({
      status: 200,
      headers: { "set-cookie": "sid=secret" },
      body: "/** @name Test */",
    });
    await expect(fetchScript("https://plugins.example.com/test.js")).resolves.toBe(
      "/** @name Test */",
    );
    expect(mocks.request).toHaveBeenCalledTimes(1);
    expect(mocks.request.mock.calls[0][0]).toMatchObject({
      url: "https://plugins.example.com/test.js",
      method: "GET",
      useCookies: false,
    });
    expect(mocks.request.mock.calls[0][0]).not.toHaveProperty("headers");
  });
});

describe("getDeclaredPluginOnlineProviders", () => {
  it("只返回已启用且 ready 的插件声明，过滤非法项并按 id 排序", () => {
    mocks.listPlugins.mockReturnValue([
      pluginInfo("zeta", true, "ready", [
        { platform: "kugou", features: ["songUrl", "search", "search"] },
        { platform: "qqmusic", features: ["lyrics"] },
        { platform: "bogus" as Platform, features: ["search"] },
        { platform: "netease", features: [] },
      ]),
      pluginInfo("alpha", true, "ready", [{ platform: "qqmusic", features: ["search"] }]),
      pluginInfo("disabled-plugin", false, "ready", [
        { platform: "qqmusic", features: ["search"] },
      ]),
      pluginInfo("loading-plugin", true, "loading", [
        { platform: "qqmusic", features: ["search"] },
      ]),
      pluginInfo("error-plugin", true, "error", [{ platform: "qqmusic", features: ["search"] }]),
      pluginInfo("unloaded-plugin", true, "unloaded", [
        { platform: "qqmusic", features: ["search"] },
      ]),
      pluginInfo("silent", true, "ready", []),
    ]);

    expect(getDeclaredPluginOnlineProviders()).toEqual([
      { id: "plugin:alpha:qqmusic", kind: "plugin", platform: "qqmusic", features: ["search"] },
      {
        id: "plugin:zeta:kugou",
        kind: "plugin",
        platform: "kugou",
        features: ["songUrl", "search"],
      },
      { id: "plugin:zeta:qqmusic", kind: "plugin", platform: "qqmusic", features: ["lyrics"] },
    ]);
  });

  it("supportsDeclaredPluginCapability 只认可启用、ready 且声明了该功能的插件", () => {
    const runtime: RuntimeLike = {
      enabled: true,
      status: {
        state: "ready",
        onlineCapabilities: [
          { platform: "qqmusic", features: ["search", "songUrl"] },
          { platform: "kugou", features: ["lyrics"] },
        ],
      },
    };
    mocks.getPluginRuntime.mockReturnValue(runtime);
    expect(supportsDeclaredPluginCapability("demo", "qqmusic", "search")).toBe(true);
    expect(supportsDeclaredPluginCapability("demo", "qqmusic", "songUrl")).toBe(true);
    expect(supportsDeclaredPluginCapability("demo", "kugou", "lyrics")).toBe(true);
    // 功能声明在其它平台不算
    expect(supportsDeclaredPluginCapability("demo", "qqmusic", "lyrics")).toBe(false);
    expect(supportsDeclaredPluginCapability("demo", "netease", "search")).toBe(false);
    expect(supportsDeclaredPluginCapability("demo", "bogus" as Platform, "search")).toBe(false);
    expect(supportsDeclaredPluginCapability("demo", "qqmusic", "bogus" as OnlineFeature)).toBe(
      false,
    );

    runtime.enabled = false;
    expect(supportsDeclaredPluginCapability("demo", "qqmusic", "search")).toBe(false);
    runtime.enabled = true;
    runtime.status = { state: "loading" };
    expect(supportsDeclaredPluginCapability("demo", "qqmusic", "search")).toBe(false);
    mocks.getPluginRuntime.mockReturnValue(undefined);
    expect(supportsDeclaredPluginCapability("missing", "qqmusic", "search")).toBe(false);
  });
});

describe("onDeclaredPluginOnlineProvidersChange", () => {
  it("仅当有效提供方列表变化时回调，并支持退订", () => {
    mocks.listPlugins.mockReturnValue([
      pluginInfo("demo", true, "ready", [{ platform: "qqmusic", features: ["search"] }]),
    ]);
    const listener = vi.fn();
    const unsubscribe = onDeclaredPluginOnlineProvidersChange(listener);

    emitStatus();
    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener).toHaveBeenLastCalledWith([
      { id: "plugin:demo:qqmusic", kind: "plugin", platform: "qqmusic", features: ["search"] },
    ]);

    // 状态事件但有效列表未变，不重复通知
    emitStatus();
    expect(listener).toHaveBeenCalledTimes(1);

    // 仅新增非法声明，规整后仍为空，不通知
    mocks.listPlugins.mockReturnValue([
      pluginInfo("demo", true, "ready", [
        { platform: "qqmusic", features: ["search"] },
        { platform: "bogus" as Platform, features: ["search"] },
        { platform: "kugou", features: [] },
      ]),
    ]);
    emitStatus();
    expect(listener).toHaveBeenCalledTimes(1);

    // 声明被撤回，通知空列表
    mocks.listPlugins.mockReturnValue([pluginInfo("demo", true, "ready", [])]);
    emitStatus();
    expect(listener).toHaveBeenCalledTimes(2);
    expect(listener).toHaveBeenLastCalledWith([]);

    unsubscribe();
    mocks.listPlugins.mockReturnValue([
      pluginInfo("demo", true, "ready", [{ platform: "qqmusic", features: ["search"] }]),
    ]);
    emitStatus();
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it("多个订阅者各自收到同一份最新列表", () => {
    mocks.listPlugins.mockReturnValue([]);
    const first = vi.fn();
    const second = vi.fn();
    const offFirst = onDeclaredPluginOnlineProvidersChange(first);
    const offSecond = onDeclaredPluginOnlineProvidersChange(second);

    mocks.listPlugins.mockReturnValue([
      pluginInfo("demo", true, "ready", [{ platform: "kugou", features: ["search"] }]),
    ]);
    emitStatus();
    expect(first).toHaveBeenCalledWith([
      { id: "plugin:demo:kugou", kind: "plugin", platform: "kugou", features: ["search"] },
    ]);
    expect(second).toHaveBeenCalledWith(first.mock.calls[0][0]);
    offFirst();
    offSecond();
  });
});
