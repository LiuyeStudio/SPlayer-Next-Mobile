import { beforeEach, describe, expect, it, vi } from "vitest";
import type {
  PluginErrorPayload,
  PluginInfo,
  PluginRegistration,
  SourceCapability,
} from "@shared/types/plugin";
import type { PluginOnlineCapability } from "@shared/types/online";

interface HostCallbacks {
  onReady: (
    pluginId: string,
    sources: Record<string, SourceCapability>,
    onlineCapabilities?: PluginOnlineCapability[],
  ) => void;
  onRegistered: (pluginId: string, registration: PluginRegistration) => void;
  onFatal: (pluginId: string, error: PluginErrorPayload) => void;
  onHostLost: () => void;
}

const mocks = vi.hoisted(() => ({
  callbacks: null as HostCallbacks | null,
  loadPlugin: vi.fn(),
  unloadPlugin: vi.fn(),
  isPluginReady: vi.fn(() => false),
  sendSettingsUpdate: vi.fn(),
  readText: vi.fn(),
  writeText: vi.fn(),
  mkdir: vi.fn(),
  remove: vi.fn(),
  getPrefs: vi.fn(),
  setPref: vi.fn(),
  removePref: vi.fn(),
  fetchScript: vi.fn(),
  dispatchHostCall: vi.fn(),
  storageDrop: vi.fn(),
  registerPluginLocales: vi.fn(),
  unregisterPluginLocales: vi.fn(),
  searchPluginSource: vi.fn(),
  matchPluginCover: vi.fn(),
  matchPluginLyric: vi.fn(),
}));

vi.mock("../plugins/store", () => ({
  storePlugin: {
    readText: mocks.readText,
    writeText: mocks.writeText,
    mkdir: mocks.mkdir,
    remove: mocks.remove,
    getPrefs: mocks.getPrefs,
    setPref: mocks.setPref,
    removePref: mocks.removePref,
  },
}));
vi.mock("../core/paths", () => ({ dataPath: async (...parts: string[]) => parts.join("/") }));
vi.mock("./dispatch", () => ({ dispatchHostCall: mocks.dispatchHostCall }));
vi.mock("./net", () => ({ fetchMarket: vi.fn(), fetchScript: mocks.fetchScript }));
vi.mock("./sandbox", () => ({
  isPluginReady: mocks.isPluginReady,
  loadPlugin: mocks.loadPlugin,
  setPluginHostCallbacks: (callbacks: HostCallbacks) => {
    mocks.callbacks = callbacks;
  },
  unloadPlugin: mocks.unloadPlugin,
  sendSettingsUpdate: mocks.sendSettingsUpdate,
}));
vi.mock("./storage", () => ({ storageDrop: mocks.storageDrop }));
vi.mock("./metadata", () => ({
  matchPluginCover: mocks.matchPluginCover,
  matchPluginLyric: mocks.matchPluginLyric,
}));
vi.mock("./search", () => ({ searchPluginSource: mocks.searchPluginSource }));
vi.mock("@/i18n/plugin-locales", () => ({
  registerPluginLocales: mocks.registerPluginLocales,
  unregisterPluginLocales: mocks.unregisterPluginLocales,
}));

const PLUGIN_ID = "online-test";

const SCRIPT_V1 = [
  "/**",
  ` * @id ${PLUGIN_ID}`,
  " * @name Online Test",
  " * @version 1.0.0",
  " * @platforms qqmusic, bogus",
  " * @capabilities search, songUrl, bogus",
  " */",
  "splayer.register({});",
].join("\n");

const SCRIPT_V2 = [
  "/**",
  ` * @id ${PLUGIN_ID}`,
  " * @name Online Test",
  " * @version 2.0.0",
  " * @platforms kugou",
  " * @capabilities lyrics",
  " */",
  "splayer.register({});",
].join("\n");

const SCRIPT_V3 = [
  "/**",
  ` * @id ${PLUGIN_ID}`,
  " * @name Online Test",
  " * @version 3.0.0",
  " */",
  "splayer.register({});",
].join("\n");

/**
 * 构造注册上报载荷
 * @param onlineCapabilities - 运行时在线能力声明
 * @returns 完整注册载荷
 */
const registration = (onlineCapabilities: PluginOnlineCapability[]): PluginRegistration => ({
  events: [],
  controls: false,
  settings: [],
  menus: [],
  locales: {},
  onlineCapabilities,
});

/**
 * 初始化真实注册表与在线能力查询模块
 * @returns 注册表与查询模块
 */
const setup = async () => {
  const registry = await import("./registry");
  const capabilities = await import("./onlineCapabilities");
  await registry.initPluginRegistry({} as never);
  return { registry, capabilities };
};

/**
 * 取注册表回调集合，未绑定时直接失败
 * @returns 宿主回调
 */
const callbacks = (): HostCallbacks => {
  if (!mocks.callbacks) throw new Error("plugin host callbacks not registered");
  return mocks.callbacks;
};

/**
 * 取指定插件的插件信息
 * @param registry - 注册表模块
 * @returns 插件信息
 */
const infoOf = (registry: typeof import("./registry")): PluginInfo => {
  const info = registry.listPlugins().find((entry) => entry.manifest.id === PLUGIN_ID);
  if (!info) throw new Error("plugin not installed");
  return info;
};

beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  mocks.callbacks = null;
  mocks.isPluginReady.mockReturnValue(false);
  mocks.loadPlugin.mockResolvedValue({});
  mocks.unloadPlugin.mockReturnValue(undefined);
  mocks.sendSettingsUpdate.mockReturnValue(undefined);
  mocks.readText.mockRejectedValue(new Error("missing"));
  mocks.writeText.mockResolvedValue(undefined);
  mocks.mkdir.mockResolvedValue(undefined);
  mocks.remove.mockResolvedValue(undefined);
  mocks.getPrefs.mockResolvedValue({ values: {} });
  mocks.setPref.mockResolvedValue(undefined);
  mocks.removePref.mockResolvedValue(undefined);
  mocks.fetchScript.mockResolvedValue("");
  mocks.storageDrop.mockResolvedValue(undefined);
});

describe("注册表在线能力生命周期", () => {
  it("安装后就绪状态只含静态声明，运行时声明替换并参与合并", async () => {
    const { registry, capabilities } = await setup();
    const installed = await registry.installFromSource(SCRIPT_V1);
    expect(installed).toMatchObject({ ok: true, id: PLUGIN_ID });
    expect(mocks.loadPlugin).toHaveBeenCalledTimes(1);

    const readyInfo = infoOf(registry);
    expect(readyInfo.status).toMatchObject({
      state: "ready",
      onlineCapabilities: [{ platform: "qqmusic", features: ["search", "songUrl"] }],
    });
    expect(capabilities.getDeclaredPluginOnlineProviders()).toEqual([
      {
        id: `plugin:${PLUGIN_ID}:qqmusic`,
        kind: "plugin",
        platform: "qqmusic",
        features: ["search", "songUrl"],
      },
    ]);
    expect(capabilities.supportsDeclaredPluginCapability(PLUGIN_ID, "qqmusic", "search")).toBe(
      true,
    );
    expect(capabilities.supportsDeclaredPluginCapability(PLUGIN_ID, "kugou", "search")).toBe(false);

    // 运行时声明新平台并夹带非法项：与静态声明合并，非法项被过滤
    callbacks().onRegistered(PLUGIN_ID, {
      ...registration([
        { platform: "kugou", features: ["search", "bogus" as never, "search"] },
        { platform: "netease", features: [] },
      ]),
      events: ["trackChange"],
    });
    expect(infoOf(registry).status).toMatchObject({
      state: "ready",
      events: ["trackChange"],
      onlineCapabilities: [
        { platform: "qqmusic", features: ["search", "songUrl"] },
        { platform: "kugou", features: ["search"] },
      ],
    });
    expect(capabilities.getDeclaredPluginOnlineProviders().map((item) => item.id)).toEqual([
      `plugin:${PLUGIN_ID}:kugou`,
      `plugin:${PLUGIN_ID}:qqmusic`,
    ]);
    expect(capabilities.supportsDeclaredPluginCapability(PLUGIN_ID, "kugou", "search")).toBe(true);
    expect(capabilities.supportsDeclaredPluginCapability(PLUGIN_ID, "kugou", "lyrics")).toBe(false);

    // 再次注册仅替换运行时声明，不丢掉静态声明
    callbacks().onRegistered(
      PLUGIN_ID,
      registration([{ platform: "netease", features: ["lyrics", "search"] }]),
    );
    expect(capabilities.getDeclaredPluginOnlineProviders()).toEqual([
      {
        id: `plugin:${PLUGIN_ID}:netease`,
        kind: "plugin",
        platform: "netease",
        features: ["lyrics", "search"],
      },
      {
        id: `plugin:${PLUGIN_ID}:qqmusic`,
        kind: "plugin",
        platform: "qqmusic",
        features: ["search", "songUrl"],
      },
    ]);
    expect(capabilities.supportsDeclaredPluginCapability(PLUGIN_ID, "kugou", "search")).toBe(false);
    expect(capabilities.supportsDeclaredPluginCapability(PLUGIN_ID, "netease", "lyrics")).toBe(
      true,
    );

    // 空数组撤回运行时声明，静态声明仍在
    callbacks().onRegistered(PLUGIN_ID, registration([]));
    expect(capabilities.getDeclaredPluginOnlineProviders()).toEqual([
      {
        id: `plugin:${PLUGIN_ID}:qqmusic`,
        kind: "plugin",
        platform: "qqmusic",
        features: ["search", "songUrl"],
      },
    ]);
    expect(capabilities.supportsDeclaredPluginCapability(PLUGIN_ID, "netease", "lyrics")).toBe(
      false,
    );
  });

  it("onReady 携带声明时采纳并规整，未携带时保留已有运行时声明", async () => {
    const { registry, capabilities } = await setup();
    await registry.installFromSource(SCRIPT_V1);
    callbacks().onReady(PLUGIN_ID, {}, [
      { platform: "netease", features: ["search", "bogus" as never] },
    ]);
    expect(capabilities.getDeclaredPluginOnlineProviders()).toEqual([
      {
        id: `plugin:${PLUGIN_ID}:netease`,
        kind: "plugin",
        platform: "netease",
        features: ["search"],
      },
      {
        id: `plugin:${PLUGIN_ID}:qqmusic`,
        kind: "plugin",
        platform: "qqmusic",
        features: ["search", "songUrl"],
      },
    ]);
    // 未携带第三参（旧宿主协议）不清空既有声明
    callbacks().onReady(PLUGIN_ID, {});
    expect(capabilities.supportsDeclaredPluginCapability(PLUGIN_ID, "netease", "search")).toBe(
      true,
    );
    // 显式空数组清空运行时声明
    callbacks().onReady(PLUGIN_ID, {}, []);
    expect(capabilities.supportsDeclaredPluginCapability(PLUGIN_ID, "netease", "search")).toBe(
      false,
    );
    expect(capabilities.getDeclaredPluginOnlineProviders()).toHaveLength(1);
  });

  it("禁用后不再提供在线能力，重新启用需等脚本重新注册运行时声明", async () => {
    const { registry, capabilities } = await setup();
    await registry.installFromSource(SCRIPT_V1);
    callbacks().onRegistered(
      PLUGIN_ID,
      registration([{ platform: "netease", features: ["search"] }]),
    );
    const listener = vi.fn();
    const unsubscribe = capabilities.onDeclaredPluginOnlineProvidersChange(listener);
    const callsBefore = listener.mock.calls.length;

    await registry.setPluginEnabled(PLUGIN_ID, false);
    expect(mocks.unloadPlugin).toHaveBeenCalledWith(PLUGIN_ID);
    expect(infoOf(registry)).toMatchObject({ enabled: false, status: { state: "disabled" } });
    expect(capabilities.getDeclaredPluginOnlineProviders()).toEqual([]);
    expect(capabilities.supportsDeclaredPluginCapability(PLUGIN_ID, "qqmusic", "search")).toBe(
      false,
    );
    expect(listener.mock.calls.length).toBe(callsBefore + 1);
    expect(listener).toHaveBeenLastCalledWith([]);

    await registry.setPluginEnabled(PLUGIN_ID, true);
    expect(mocks.loadPlugin).toHaveBeenCalledTimes(2);
    expect(infoOf(registry)).toMatchObject({ enabled: true, status: { state: "ready" } });
    // 重新加载后运行时声明已清空，只剩静态声明
    expect(capabilities.getDeclaredPluginOnlineProviders()).toEqual([
      {
        id: `plugin:${PLUGIN_ID}:qqmusic`,
        kind: "plugin",
        platform: "qqmusic",
        features: ["search", "songUrl"],
      },
    ]);
    expect(capabilities.supportsDeclaredPluginCapability(PLUGIN_ID, "netease", "search")).toBe(
      false,
    );
    unsubscribe();
  });

  it("onFatal 与启动失败都会清空运行时声明并停止提供能力", async () => {
    const { registry, capabilities } = await setup();
    await registry.installFromSource(SCRIPT_V1);
    callbacks().onRegistered(
      PLUGIN_ID,
      registration([{ platform: "netease", features: ["search"] }]),
    );
    callbacks().onFatal(PLUGIN_ID, { code: "SCRIPT_ERROR", message: "boom" });
    expect(infoOf(registry).status).toMatchObject({ state: "error" });
    expect(capabilities.getDeclaredPluginOnlineProviders()).toEqual([]);
    expect(capabilities.supportsDeclaredPluginCapability(PLUGIN_ID, "qqmusic", "search")).toBe(
      false,
    );

    // 重新启用时加载失败，不得恢复上一次的运行时声明
    callbacks().onRegistered(
      PLUGIN_ID,
      registration([{ platform: "netease", features: ["search"] }]),
    );
    mocks.loadPlugin.mockRejectedValueOnce(new Error("load failed"));
    await registry.setPluginEnabled(PLUGIN_ID, false);
    await registry.setPluginEnabled(PLUGIN_ID, true);
    expect(infoOf(registry).status).toMatchObject({ state: "error" });
    expect(capabilities.getDeclaredPluginOnlineProviders()).toEqual([]);
    expect(capabilities.supportsDeclaredPluginCapability(PLUGIN_ID, "qqmusic", "search")).toBe(
      false,
    );
  });

  it("更新脚本后静态声明随新清单替换，运行时声明被清空", async () => {
    const { registry, capabilities } = await setup();
    const installed = await registry.installFromSource(
      SCRIPT_V1,
      "https://plugins.example.com/online-test.js",
    );
    expect(installed.ok).toBe(true);
    callbacks().onRegistered(
      PLUGIN_ID,
      registration([{ platform: "netease", features: ["search"] }]),
    );
    expect(capabilities.getDeclaredPluginOnlineProviders()).toHaveLength(2);

    mocks.fetchScript.mockResolvedValue(SCRIPT_V2);
    const checked = await registry.checkPluginUpdate(PLUGIN_ID);
    expect(checked).toMatchObject({ ok: true, hasUpdate: true });
    const updated = await registry.applyPluginUpdate(PLUGIN_ID);
    expect(updated.ok).toBe(true);
    expect(infoOf(registry).status).toMatchObject({
      state: "ready",
      onlineCapabilities: [{ platform: "kugou", features: ["lyrics"] }],
    });
    expect(capabilities.getDeclaredPluginOnlineProviders()).toEqual([
      {
        id: `plugin:${PLUGIN_ID}:kugou`,
        kind: "plugin",
        platform: "kugou",
        features: ["lyrics"],
      },
    ]);
    expect(capabilities.supportsDeclaredPluginCapability(PLUGIN_ID, "qqmusic", "search")).toBe(
      false,
    );
    expect(capabilities.supportsDeclaredPluginCapability(PLUGIN_ID, "netease", "search")).toBe(
      false,
    );
    expect(capabilities.supportsDeclaredPluginCapability(PLUGIN_ID, "kugou", "lyrics")).toBe(true);

    // 新脚本不再声明在线能力时，旧静态声明不得残留
    mocks.fetchScript.mockResolvedValue(SCRIPT_V3);
    expect(await registry.checkPluginUpdate(PLUGIN_ID)).toMatchObject({
      ok: true,
      hasUpdate: true,
    });
    expect((await registry.applyPluginUpdate(PLUGIN_ID)).ok).toBe(true);
    expect(infoOf(registry).status).toMatchObject({ state: "ready", onlineCapabilities: [] });
    expect(capabilities.getDeclaredPluginOnlineProviders()).toEqual([]);
    expect(capabilities.supportsDeclaredPluginCapability(PLUGIN_ID, "kugou", "lyrics")).toBe(false);
  });

  it("订阅只在有效列表变化时收到最新列表", async () => {
    const { registry, capabilities } = await setup();
    const listener = vi.fn();
    const unsubscribe = capabilities.onDeclaredPluginOnlineProvidersChange(listener);

    await registry.installFromSource(SCRIPT_V1);
    const afterInstallCalls = listener.mock.calls.length;
    expect(listener).toHaveBeenLastCalledWith([
      {
        id: `plugin:${PLUGIN_ID}:qqmusic`,
        kind: "plugin",
        platform: "qqmusic",
        features: ["search", "songUrl"],
      },
    ]);

    // 仅新增非法运行时声明，有效列表不变
    callbacks().onRegistered(
      PLUGIN_ID,
      registration([{ platform: "kugou", features: ["bogus" as never] }]),
    );
    expect(listener).toHaveBeenCalledTimes(afterInstallCalls);

    // 与静态声明完全相同的运行时声明，有效列表不变
    callbacks().onRegistered(
      PLUGIN_ID,
      registration([{ platform: "qqmusic", features: ["search"] }]),
    );
    expect(listener).toHaveBeenCalledTimes(afterInstallCalls);

    callbacks().onRegistered(
      PLUGIN_ID,
      registration([{ platform: "netease", features: ["search"] }]),
    );
    expect(listener).toHaveBeenCalledTimes(afterInstallCalls + 1);
    expect(listener).toHaveBeenLastCalledWith([
      {
        id: `plugin:${PLUGIN_ID}:netease`,
        kind: "plugin",
        platform: "netease",
        features: ["search"],
      },
      {
        id: `plugin:${PLUGIN_ID}:qqmusic`,
        kind: "plugin",
        platform: "qqmusic",
        features: ["search", "songUrl"],
      },
    ]);

    unsubscribe();
    await registry.setPluginEnabled(PLUGIN_ID, false);
    expect(listener).toHaveBeenCalledTimes(afterInstallCalls + 1);
  });
});
