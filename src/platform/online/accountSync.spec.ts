import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { reactive } from "vue";
import { flushPromises } from "@vue/test-utils";
import type { Platform, PlatformProfile } from "@shared/types/platform";
import type { PlatformAccountAdapter } from "@/apis/login/platform";

type AccountModule = typeof import("./accountSync");

const state = vi.hoisted(() => {
  const profiles = new Map<Platform, PlatformProfile | null>();
  const dataStore = {
    getPlatformProfile: vi.fn((platform: Platform) => profiles.get(platform) ?? null),
    setPlatformProfile: vi.fn((platform: Platform, profile: PlatformProfile | null) => {
      if (profile) profiles.set(platform, profile);
      else profiles.delete(platform);
    }),
    clearPlatformProfile: vi.fn((platform: Platform) => {
      profiles.delete(platform);
    }),
  };
  return {
    runtimePlatform: "android" as "android" | "web",
    preferredPlatform: "netease" as Platform,
    adapters: new Map<Platform, PlatformAccountAdapter>(),
    preferenceListeners: new Set<
      (next: { preferredPlatform: Platform; fallbackToNetease: boolean }) => void
    >(),
    profiles,
    dataStore,
    userStore: null as unknown as {
      isLoggedIn: boolean;
      profile: PlatformProfile | null;
    },
  };
});

vi.mock("@/platform/capabilities", () => ({
  get platform() {
    return state.runtimePlatform;
  },
}));

vi.mock("@/platform/online/preferences", () => ({
  getOnlineRoutingPreferences: () => ({
    preferredPlatform: state.preferredPlatform,
    fallbackToNetease: true,
  }),
  onOnlineRoutingPreferencesChange: (
    listener: (next: { preferredPlatform: Platform; fallbackToNetease: boolean }) => void,
  ) => {
    state.preferenceListeners.add(listener);
    return () => state.preferenceListeners.delete(listener);
  },
}));

vi.mock("@/apis/login/platform", () => ({
  getPlatformAccountAdapter: (platform: Platform) => {
    const adapter = state.adapters.get(platform);
    if (!adapter) throw new Error(`未实现平台：${platform}`);
    return adapter;
  },
}));

vi.mock("@/stores/data", () => ({
  useDataStore: () => state.dataStore,
}));

vi.mock("@/stores/user", () => ({
  useUserStore: () => state.userStore,
}));

const makeProfile = (userId: string): PlatformProfile => ({
  userId,
  nickname: `用户${userId}`,
  avatarUrl: `https://example.com/${userId}.jpg`,
  isVip: false,
});

/**
 * 注册测试平台适配器
 * @param platform - 测试平台
 * @param fetchProfile - 资料拉取实现
 * @returns 注册后的账号适配器
 */
const setAdapter = (
  platform: Platform,
  fetchProfile: () => Promise<PlatformProfile | null>,
): PlatformAccountAdapter => {
  const adapter: PlatformAccountAdapter = {
    displayNameKey: `platform.${platform}`,
    userIdLabel: "ID",
    fetchProfile,
    logout: vi.fn(async () => {}),
  };
  state.adapters.set(platform, adapter);
  return adapter;
};

let activeModule: AccountModule | null = null;
let stopSync: (() => void) | null = null;

/**
 * 按运行平台重新加载账号同步模块
 * @param runtimePlatform - 模拟的运行平台
 * @returns 加载后的账号同步模块
 */
const loadModule = async (
  runtimePlatform: "android" | "web" = "android",
): Promise<AccountModule> => {
  state.runtimePlatform = runtimePlatform;
  vi.resetModules();
  activeModule = await import("./accountSync");
  return activeModule;
};

beforeEach(() => {
  state.adapters.clear();
  state.profiles.clear();
  state.preferenceListeners.clear();
  state.preferredPlatform = "netease";
  state.userStore = reactive({ isLoggedIn: false, profile: null as PlatformProfile | null });
  state.dataStore.getPlatformProfile.mockClear();
  state.dataStore.setPlatformProfile.mockClear();
  state.dataStore.clearPlatformProfile.mockClear();
  activeModule = null;
  stopSync = null;
});

afterEach(() => {
  stopSync?.();
  stopSync = null;
  Reflect.deleteProperty(document, "visibilityState");
  vi.restoreAllMocks();
});

describe("平台账号资料同步", () => {
  it("同一平台的并发刷新合并为一次请求并写入 data store", async () => {
    const mod = await loadModule();
    const qqProfile = makeProfile("qq-1");
    let resolveProfile!: (profile: PlatformProfile | null) => void;
    const pending = new Promise<PlatformProfile | null>((resolve) => {
      resolveProfile = resolve;
    });
    const fetchProfile = vi.fn(() => pending);
    setAdapter("qqmusic", fetchProfile);

    const first = mod.refreshPlatformAccount("qqmusic");
    const second = mod.refreshPlatformAccount("qqmusic");
    expect(fetchProfile).toHaveBeenCalledTimes(1);

    resolveProfile(qqProfile);
    await expect(Promise.all([first, second])).resolves.toEqual([qqProfile, qqProfile]);
    expect(state.dataStore.setPlatformProfile).toHaveBeenCalledWith("qqmusic", qqProfile);

    await mod.refreshPlatformAccount("qqmusic");
    expect(fetchProfile).toHaveBeenCalledTimes(2);
  });

  it("不同平台互不合并，请求失败或未登录时保留空资料", async () => {
    const mod = await loadModule();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const qqProfile = makeProfile("qq-2");
    setAdapter(
      "qqmusic",
      vi.fn(async () => qqProfile),
    );
    setAdapter(
      "netease",
      vi.fn(async () => null),
    );
    setAdapter(
      "kugou",
      vi.fn(async () => Promise.reject(new Error("请求失败"))),
    );

    const [qqResult, neteaseResult, kugouResult] = await Promise.all([
      mod.refreshPlatformAccount("qqmusic"),
      mod.refreshPlatformAccount("netease"),
      mod.refreshPlatformAccount("kugou"),
    ]);

    expect(qqResult).toEqual(qqProfile);
    expect(neteaseResult).toBeNull();
    expect(kugouResult).toBeNull();
    expect(state.dataStore.setPlatformProfile).toHaveBeenCalledWith("qqmusic", qqProfile);
    expect(state.dataStore.setPlatformProfile).toHaveBeenCalledWith("netease", null);
    expect(state.dataStore.setPlatformProfile).toHaveBeenCalledWith("kugou", null);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it("当前平台没有账号适配器时返回 null 且不写入资料", async () => {
    const mod = await loadModule();
    await expect(mod.refreshPlatformAccount("migu")).resolves.toBeNull();
    expect(state.dataStore.setPlatformProfile).not.toHaveBeenCalled();
    expect(mod.resolvePlatformAccountAdapter("migu")).toBeNull();
  });

  it("清理账号使旧请求失效且不影响清理后的新刷新", async () => {
    const mod = await loadModule();
    const oldProfile = makeProfile("qq-old");
    const freshProfile = makeProfile("qq-new");
    let resolveOld!: (profile: PlatformProfile | null) => void;
    let resolveFresh!: (profile: PlatformProfile | null) => void;
    const oldRequest = new Promise<PlatformProfile | null>((resolve) => {
      resolveOld = resolve;
    });
    const freshRequest = new Promise<PlatformProfile | null>((resolve) => {
      resolveFresh = resolve;
    });
    const fetchProfile = vi
      .fn<() => Promise<PlatformProfile | null>>()
      .mockImplementationOnce(() => oldRequest)
      .mockImplementationOnce(() => freshRequest);
    setAdapter("qqmusic", fetchProfile);
    state.profiles.set("qqmusic", oldProfile);

    const oldTask = mod.refreshPlatformAccount("qqmusic");
    mod.invalidatePlatformAccount("qqmusic");
    expect(state.dataStore.getPlatformProfile("qqmusic")).toBeNull();
    expect(state.dataStore.clearPlatformProfile).toHaveBeenCalledWith("qqmusic");

    const freshTask = mod.refreshPlatformAccount("qqmusic");
    expect(fetchProfile).toHaveBeenCalledTimes(2);
    resolveOld(oldProfile);
    await expect(oldTask).resolves.toBeNull();
    expect(state.dataStore.getPlatformProfile("qqmusic")).toBeNull();

    resolveFresh(freshProfile);
    await expect(freshTask).resolves.toEqual(freshProfile);
    expect(state.dataStore.getPlatformProfile("qqmusic")).toEqual(freshProfile);
    expect(state.dataStore.setPlatformProfile).not.toHaveBeenCalledWith("qqmusic", oldProfile);
  });

  it("桌面启动同步器时不注册监听也不拉取资料", async () => {
    const mod = await loadModule("web");
    const fetchProfile = vi.fn(async () => makeProfile("qq-desktop"));
    setAdapter("qqmusic", fetchProfile);
    state.preferredPlatform = "qqmusic";

    const stop = mod.startCurrentPlatformAccountSync();

    expect(fetchProfile).not.toHaveBeenCalled();
    expect(state.preferenceListeners.size).toBe(0);
    expect(() => stop()).not.toThrow();
  });
});

describe("Android 当前平台账号同步器", () => {
  it("随偏好、聚焦与可见性刷新当前平台，不跨平台混用资料", async () => {
    const mod = await loadModule();
    const neteaseProfile = makeProfile("ne-1");
    const qqProfile = makeProfile("qq-1");
    const netease = setAdapter(
      "netease",
      vi.fn(async () => neteaseProfile),
    );
    const qqmusic = setAdapter(
      "qqmusic",
      vi.fn(async () => qqProfile),
    );
    stopSync = mod.startCurrentPlatformAccountSync();
    await flushPromises();

    expect(netease.fetchProfile).toHaveBeenCalledTimes(1);
    expect(qqmusic.fetchProfile).not.toHaveBeenCalled();
    expect(mod.startCurrentPlatformAccountSync()).toBe(stopSync);
    expect(state.preferenceListeners.size).toBe(1);

    state.preferredPlatform = "qqmusic";
    for (const listener of [...state.preferenceListeners]) {
      listener({ preferredPlatform: "qqmusic", fallbackToNetease: true });
    }
    await flushPromises();
    expect(qqmusic.fetchProfile).toHaveBeenCalledTimes(1);
    expect(state.dataStore.setPlatformProfile).toHaveBeenLastCalledWith("qqmusic", qqProfile);
    expect(state.dataStore.getPlatformProfile("netease")).toEqual(neteaseProfile);
    expect(state.dataStore.getPlatformProfile("qqmusic")).toEqual(qqProfile);

    for (const listener of [...state.preferenceListeners]) {
      listener({ preferredPlatform: "qqmusic", fallbackToNetease: false });
    }
    await flushPromises();
    expect(qqmusic.fetchProfile).toHaveBeenCalledTimes(1);

    window.dispatchEvent(new Event("focus"));
    await flushPromises();
    expect(qqmusic.fetchProfile).toHaveBeenCalledTimes(2);

    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      value: "visible",
    });
    document.dispatchEvent(new Event("visibilitychange"));
    await flushPromises();
    expect(qqmusic.fetchProfile).toHaveBeenCalledTimes(3);
    expect(netease.fetchProfile).toHaveBeenCalledTimes(1);
  });

  it("网易云登录态变化时同步或清理其资料", async () => {
    const mod = await loadModule();
    const neteaseProfile = makeProfile("ne-2");
    const netease = setAdapter(
      "netease",
      vi.fn(async () => neteaseProfile),
    );
    stopSync = mod.startCurrentPlatformAccountSync();
    await flushPromises();
    expect(netease.fetchProfile).toHaveBeenCalledTimes(1);
    expect(state.dataStore.setPlatformProfile).toHaveBeenLastCalledWith("netease", neteaseProfile);

    state.userStore.profile = neteaseProfile;
    state.userStore.isLoggedIn = true;
    await flushPromises();
    expect(netease.fetchProfile).toHaveBeenCalledTimes(2);
    expect(state.dataStore.setPlatformProfile).toHaveBeenLastCalledWith("netease", neteaseProfile);

    const switchedProfile = makeProfile("ne-3");
    state.userStore.profile = switchedProfile;
    await flushPromises();
    expect(netease.fetchProfile).toHaveBeenCalledTimes(3);

    state.userStore.profile = null;
    state.userStore.isLoggedIn = false;
    await flushPromises();
    expect(state.dataStore.clearPlatformProfile).toHaveBeenCalledWith("netease");
    expect(state.dataStore.getPlatformProfile("netease")).toBeNull();
    expect(netease.fetchProfile).toHaveBeenCalledTimes(3);
  });

  it("停止后移除偏好、焦点、可见性与登录态监听", async () => {
    const mod = await loadModule();
    const neteaseProfile = makeProfile("ne-3");
    const netease = setAdapter(
      "netease",
      vi.fn(async () => neteaseProfile),
    );
    const stop = mod.startCurrentPlatformAccountSync();
    await flushPromises();
    expect(netease.fetchProfile).toHaveBeenCalledTimes(1);

    stop();
    stopSync = null;
    expect(state.preferenceListeners.size).toBe(0);
    window.dispatchEvent(new Event("focus"));
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      value: "visible",
    });
    document.dispatchEvent(new Event("visibilitychange"));
    state.userStore.profile = neteaseProfile;
    state.userStore.isLoggedIn = true;
    await flushPromises();
    expect(netease.fetchProfile).toHaveBeenCalledTimes(1);
  });
});
