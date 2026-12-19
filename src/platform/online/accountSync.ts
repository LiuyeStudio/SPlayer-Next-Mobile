import { watch } from "vue";
import type { Platform, PlatformProfile } from "@shared/types/platform";
import { getPlatformAccountAdapter, type PlatformAccountAdapter } from "@/apis/login/platform";
import { platform as runtimePlatform } from "@/platform/capabilities";
import {
  getOnlineRoutingPreferences,
  onOnlineRoutingPreferencesChange,
} from "@/platform/online/preferences";
import { useDataStore } from "@/stores/data";
import { useUserStore } from "@/stores/user";

/** 同一平台正在进行的资料刷新，避免启动、聚焦与偏好切换重复请求 */
const pendingRefreshes = new Map<Platform, Promise<PlatformProfile | null>>();

/** 各平台账号代次，退出登录或清理资料后使旧请求结果失效 */
const accountVersions = new Map<Platform, number>();

/** 当前已启动的同步器停止函数，重复启动时复用 */
let stopActiveSync: (() => void) | null = null;

/**
 * 解析平台账号适配器，当前平台没有实现时返回 null
 * @param platform - 音乐平台
 * @returns 平台账号适配器或 null
 */
export const resolvePlatformAccountAdapter = (
  platform: Platform,
): PlatformAccountAdapter | null => {
  try {
    return getPlatformAccountAdapter(platform);
  } catch {
    return null;
  }
};

/**
 * 拉取指定平台的账号资料并写入全局 data store
 * @param platform - 需要同步的在线平台
 * @returns 最新资料，未登录、无适配器或请求失败时为 null
 */
export const refreshPlatformAccount = (platform: Platform): Promise<PlatformProfile | null> => {
  const pending = pendingRefreshes.get(platform);
  if (pending) return pending;
  const adapter = resolvePlatformAccountAdapter(platform);
  if (!adapter) return Promise.resolve(null);
  const dataStore = useDataStore();
  const version = accountVersions.get(platform) ?? 0;
  let task: Promise<PlatformProfile | null>;
  // 清理时需要与登记的 Promise 比较
  // eslint-disable-next-line prefer-const
  task = (async (): Promise<PlatformProfile | null> => {
    let profile: PlatformProfile | null = null;
    try {
      profile = await adapter.fetchProfile();
    } catch (error) {
      console.warn(`[platform] 刷新登录状态失败：${platform}`, error);
    }
    if ((accountVersions.get(platform) ?? 0) !== version) return null;
    dataStore.setPlatformProfile(platform, profile);
    return profile;
  })().finally(() => {
    if (pendingRefreshes.get(platform) === task) pendingRefreshes.delete(platform);
  });
  pendingRefreshes.set(platform, task);
  return task;
};

/**
 * 清除指定平台的已同步资料并使进行中的刷新失效
 * @param platform - 需要退出或清理的在线平台
 */
export const invalidatePlatformAccount = (platform: Platform): void => {
  accountVersions.set(platform, (accountVersions.get(platform) ?? 0) + 1);
  pendingRefreshes.delete(platform);
  useDataStore().clearPlatformProfile(platform);
};

/**
 * 启动全局当前平台账号同步
 *
 * 启动、偏好切换、窗口回焦或恢复可见时刷新当前平台资料，网易云登录态变化时同步或清理其资料；
 * 同步过程不会改写 preferredPlatform，仅 Android 生效
 * @returns 停止同步的函数，重复启动返回同一停止函数
 */
export const startCurrentPlatformAccountSync = (): (() => void) => {
  if (runtimePlatform !== "android") return () => {};
  if (stopActiveSync) return stopActiveSync;
  const userStore = useUserStore();

  const syncCurrentPlatform = (): void => {
    void refreshPlatformAccount(getOnlineRoutingPreferences().preferredPlatform);
  };
  syncCurrentPlatform();

  let lastPreferred = getOnlineRoutingPreferences().preferredPlatform;
  const stopPreferences = onOnlineRoutingPreferencesChange((next) => {
    if (next.preferredPlatform === lastPreferred) return;
    lastPreferred = next.preferredPlatform;
    void refreshPlatformAccount(lastPreferred);
  });

  window.addEventListener("focus", syncCurrentPlatform);
  const onVisibilityChange = (): void => {
    if (document.visibilityState === "visible") syncCurrentPlatform();
  };
  document.addEventListener("visibilitychange", onVisibilityChange);

  const stopNeteaseWatch = watch(
    () => (userStore.isLoggedIn ? (userStore.profile?.userId ?? null) : null),
    (userId) => {
      if (userId === null) {
        invalidatePlatformAccount("netease");
        return;
      }
      void refreshPlatformAccount("netease");
    },
  );

  const stop = (): void => {
    stopPreferences();
    window.removeEventListener("focus", syncCurrentPlatform);
    document.removeEventListener("visibilitychange", onVisibilityChange);
    stopNeteaseWatch();
    stopActiveSync = null;
  };
  stopActiveSync = stop;
  return stop;
};
