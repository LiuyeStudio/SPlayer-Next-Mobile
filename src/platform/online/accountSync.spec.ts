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
 * 注册网易云账号适配器
 * @param fetchProfile - 资料拉取实现
 * @returns 注册后的账号适配器
 */
const setAdapter = (
  fetchProfile: () => Promise<PlatformProfile | null>,
): PlatformAccountAdapter => {
  const adapter: PlatformAccountAdapter = {
    displayNameKey: "settings.platformLogin.platform.netease",
    userIdLabel: "UID",
    fetchProfile,
    logout: vi.fn(async () => {}),
  };
  state.adapters.set("netease", adapter);
  return adapter;
};

const retiredPlatforms: Platform[] = ["qqmusic", "kugou", "kuwo", "migu"];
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

describe("网易云账号资料同步", () => {
  it("并发的资料刷新合并为一次请求并写入 data store", async () => {
    const mod = await loadModule();
    const profile = makeProfile("ne-1");
    let resolveProfile!: (profile: PlatformProfile | null) => void;
    const pending = new Promise<PlatformProfile | null>((resolve) => {
      resolveProfile = resolve;
    });
    const fetchProfile = vi.fn(() => pending);
    setAdapter(fetchProfile);

    const first = mod.refreshPlatformAccount("netease");
    const second = mod.refreshPlatformAccount("netease");
    expect(fetchProfile).toHaveBeenCalledTimes(1);

    resolveProfile(profile);
    await expect(Promise.all([first, second])).resolves.toEqual([profile, profile]);
    expect(state.dataStore.setPlatformProfile).toHaveBeenCalledWith("netease", profile);
    expect(state.dataStore.setPlatformProfile).toHaveBeenCalledTimes(1);

    await mod.refreshPlatformAccount("netease");
    expect(fetchProfile).toHaveBeenCalledTimes(2);
  });

  it("服务端明确未登录时清除已缓存资料", async () => {
    const mod = await loadModule();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    state.profiles.set("netease", makeProfile("ne-cached"));
    setAdapter(vi.fn(async () => null));

    await expect(mod.refreshPlatformAccount("netease")).resolves.toBeNull();
    expect(state.dataStore.setPlatformProfile).toHaveBeenCalledWith("netease", null);
    expect(state.dataStore.getPlatformProfile("netease")).toBeNull();
    expect(warn).not.toHaveBeenCalled();
  });

  it("请求失败时保留已缓存资料，不把断网当成退出登录", async () => {
    const mod = await loadModule();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const cached = makeProfile("ne-cached");
    state.profiles.set("netease", cached);
    setAdapter(vi.fn(async () => Promise.reject(new Error("请求失败"))));

    await expect(mod.refreshPlatformAccount("netease")).resolves.toBeNull();
    expect(state.dataStore.getPlatformProfile("netease")).toEqual(cached);
    expect(state.dataStore.setPlatformProfile).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining("刷新登录状态失败：netease"),
      expect.any(Error),
    );
  });

  it("失败后再次刷新会重新请求并恢复同步", async () => {
    const mod = await loadModule();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const cached = makeProfile("ne-cached");
    const fresh = makeProfile("ne-fresh");
    state.profiles.set("netease", cached);
    const fetchProfile = vi
      .fn<() => Promise<PlatformProfile | null>>()
      .mockRejectedValueOnce(new Error("网络不可用"))
      .mockResolvedValueOnce(fresh);
    setAdapter(fetchProfile);

    await expect(mod.refreshPlatformAccount("netease")).resolves.toBeNull();
    expect(state.dataStore.getPlatformProfile("netease")).toEqual(cached);

    await expect(mod.refreshPlatformAccount("netease")).resolves.toEqual(fresh);
    expect(fetchProfile).toHaveBeenCalledTimes(2);
    expect(state.dataStore.setPlatformProfile).toHaveBeenCalledTimes(1);
    expect(state.dataStore.setPlatformProfile).toHaveBeenCalledWith("netease", fresh);
    expect(state.dataStore.getPlatformProfile("netease")).toEqual(fresh);
  });

  it.each(retiredPlatforms)("%s 没有账号适配器时返回 null 且不写入资料", async (platform) => {
    const mod = await loadModule();
    setAdapter(vi.fn(async () => makeProfile("ne-only")));
    await expect(mod.refreshPlatformAccount(platform)).resolves.toBeNull();
    expect(state.dataStore.setPlatformProfile).not.toHaveBeenCalled();
    expect(mod.resolvePlatformAccountAdapter(platform)).toBeNull();
  });

  it("清理账号使旧请求失效且不影响清理后的新刷新", async () => {
    const mod = await loadModule();
    const oldProfile = makeProfile("ne-old");
    const freshProfile = makeProfile("ne-new");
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
    setAdapter(fetchProfile);
    state.profiles.set("netease", oldProfile);

    const oldTask = mod.refreshPlatformAccount("netease");
    mod.invalidatePlatformAccount("netease");
    expect(state.dataStore.getPlatformProfile("netease")).toBeNull();
    expect(state.dataStore.clearPlatformProfile).toHaveBeenCalledWith("netease");

    const freshTask = mod.refreshPlatformAccount("netease");
    expect(fetchProfile).toHaveBeenCalledTimes(2);
    resolveOld(oldProfile);
    await expect(oldTask).resolves.toBeNull();
    expect(state.dataStore.getPlatformProfile("netease")).toBeNull();

    resolveFresh(freshProfile);
    await expect(freshTask).resolves.toEqual(freshProfile);
    expect(state.dataStore.getPlatformProfile("netease")).toEqual(freshProfile);
    expect(state.dataStore.setPlatformProfile).not.toHaveBeenCalledWith("netease", oldProfile);
  });

  it("清理后旧请求晚到的未登录结果不会清空新账号资料", async () => {
    const mod = await loadModule();
    const freshProfile = makeProfile("ne-fresh");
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
    setAdapter(fetchProfile);
    state.profiles.set("netease", makeProfile("ne-old"));

    const oldTask = mod.refreshPlatformAccount("netease");
    mod.invalidatePlatformAccount("netease");
    const freshTask = mod.refreshPlatformAccount("netease");
    expect(fetchProfile).toHaveBeenCalledTimes(2);

    resolveOld(null);
    await expect(oldTask).resolves.toBeNull();
    expect(state.dataStore.getPlatformProfile("netease")).toBeNull();

    resolveFresh(freshProfile);
    await expect(freshTask).resolves.toEqual(freshProfile);
    expect(state.dataStore.getPlatformProfile("netease")).toEqual(freshProfile);
    expect(state.dataStore.setPlatformProfile).toHaveBeenCalledTimes(1);
    expect(state.dataStore.setPlatformProfile).toHaveBeenCalledWith("netease", freshProfile);
  });

  it("桌面启动同步器时不拉取资料", async () => {
    const mod = await loadModule("web");
    const fetchProfile = vi.fn(async () => makeProfile("ne-desktop"));
    setAdapter(fetchProfile);

    const stop = mod.startCurrentPlatformAccountSync();

    expect(fetchProfile).not.toHaveBeenCalled();
    expect(() => stop()).not.toThrow();
  });
});

describe("Android 网易云账号同步器", () => {
  it("固定刷新网易云，焦点与可见性触发的仍是网易云资料", async () => {
    const mod = await loadModule();
    const profile = makeProfile("ne-1");
    const netease = setAdapter(vi.fn(async () => profile));
    state.preferredPlatform = "qqmusic";
    stopSync = mod.startCurrentPlatformAccountSync();
    await flushPromises();

    expect(netease.fetchProfile).toHaveBeenCalledTimes(1);
    expect(state.dataStore.setPlatformProfile).toHaveBeenCalledWith("netease", profile);
    expect(mod.startCurrentPlatformAccountSync()).toBe(stopSync);

    window.dispatchEvent(new Event("focus"));
    await flushPromises();
    expect(netease.fetchProfile).toHaveBeenCalledTimes(2);

    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      value: "visible",
    });
    document.dispatchEvent(new Event("visibilitychange"));
    await flushPromises();
    expect(netease.fetchProfile).toHaveBeenCalledTimes(3);
    expect(state.dataStore.setPlatformProfile).toHaveBeenCalledWith("netease", profile);
    expect(state.profiles.has("qqmusic")).toBe(false);
  });

  it("网易云登录态变化时同步或清理其资料", async () => {
    const mod = await loadModule();
    const profile = makeProfile("ne-2");
    const netease = setAdapter(vi.fn(async () => profile));
    stopSync = mod.startCurrentPlatformAccountSync();
    await flushPromises();
    expect(netease.fetchProfile).toHaveBeenCalledTimes(1);
    expect(state.dataStore.setPlatformProfile).toHaveBeenLastCalledWith("netease", profile);

    state.userStore.profile = profile;
    state.userStore.isLoggedIn = true;
    await flushPromises();
    expect(netease.fetchProfile).toHaveBeenCalledTimes(2);
    expect(state.dataStore.setPlatformProfile).toHaveBeenLastCalledWith("netease", profile);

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

  it("停止后移除焦点、可见性与登录态监听", async () => {
    const mod = await loadModule();
    const profile = makeProfile("ne-4");
    const netease = setAdapter(vi.fn(async () => profile));
    const stop = mod.startCurrentPlatformAccountSync();
    await flushPromises();
    expect(netease.fetchProfile).toHaveBeenCalledTimes(1);

    stop();
    stopSync = null;
    window.dispatchEvent(new Event("focus"));
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      value: "visible",
    });
    document.dispatchEvent(new Event("visibilitychange"));
    state.userStore.profile = profile;
    state.userStore.isLoggedIn = true;
    await flushPromises();
    expect(netease.fetchProfile).toHaveBeenCalledTimes(1);
  });
});
