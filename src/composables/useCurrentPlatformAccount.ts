import type { ComputedRef } from "vue";
import type { Platform, PlatformProfile } from "@shared/types/platform";
import type { PlatformAccountAdapter } from "@/apis/login/platform";
import { platform as runtimePlatform } from "@/platform/capabilities";
import {
  refreshPlatformAccount,
  resolvePlatformAccountAdapter,
} from "@/platform/online/accountSync";
import { useDataStore } from "@/stores/data";
import { usePreferredPlatform } from "./usePreferredPlatform";

/** 当前偏好平台的账号视图 */
export interface CurrentPlatformAccount {
  /** 当前偏好的在线平台 */
  platform: ComputedRef<Platform>;
  /** 当前平台已同步的账号资料，未登录为 null */
  profile: ComputedRef<PlatformProfile | null>;
  /** 当前平台是否已登录，仅表示 data store 中存在资料 */
  isLoggedIn: ComputedRef<boolean>;
  /** 当前平台适配器，桌面未实现的平台为 null */
  adapter: ComputedRef<PlatformAccountAdapter | null>;
  /** 重新拉取当前平台资料并同步到 data store */
  refresh: () => Promise<PlatformProfile | null>;
}

/**
 * 读取当前偏好平台及其已同步的账号状态
 *
 * 平台与资料均为响应式，偏好切换、登录或退出后自动更新；能力判断由调用方自行处理
 * @returns 当前平台账号视图
 */
export const useCurrentPlatformAccount = (): CurrentPlatformAccount => {
  const dataStore = useDataStore();
  const preference = usePreferredPlatform();

  const platform = computed<Platform>(() =>
    runtimePlatform === "android" ? "netease" : preference.value,
  );
  const profile = computed<PlatformProfile | null>(() =>
    dataStore.getPlatformProfile(platform.value),
  );
  const isLoggedIn = computed(() => profile.value !== null);
  const adapter = computed(() => resolvePlatformAccountAdapter(platform.value));
  const refresh = (): Promise<PlatformProfile | null> => refreshPlatformAccount(platform.value);

  return { platform, profile, isLoggedIn, adapter, refresh };
};
