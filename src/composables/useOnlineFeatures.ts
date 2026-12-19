import { computed, onScopeDispose, ref } from "vue";
import { ALL_PLATFORMS, type Platform } from "@shared/types/platform";
import { onOnlineRoutingPreferencesChange } from "@/platform/online/preferences";
import { getOnlineRoutingPreferences } from "@/platform/online/preferences";
import { useCurrentPlatformAccount } from "@/composables/useCurrentPlatformAccount";
import { useUserStore } from "@/stores/user";
import { useDataStore } from "@/stores/data";
import {
  getOnlineSurfaceAvailability,
  type OnlineSurface,
  type OnlineSurfaceAvailability,
} from "@/platform/android/online/availability";
import type { AccountPresentationPolicy } from "@/platform/android/online/netease/accountPresentation";

/**
 * 响应式解析首页与账号内容页的真实在线入口
 * @returns 全部入口的可用性、当前平台账号资料、账号呈现策略与主动刷新方法
 */
export const useOnlineFeatures = () => {
  const account = useCurrentPlatformAccount();
  const user = useUserStore();
  const data = useDataStore();
  const preferences = ref(getOnlineRoutingPreferences());
  const unsubscribe = onOnlineRoutingPreferencesChange((next) => {
    preferences.value = next;
  });
  onScopeDispose(unsubscribe);

  const authenticatedPlatforms = computed<Partial<Record<Platform, boolean>>>(() =>
    Object.fromEntries(
      ALL_PLATFORMS.map((platform) => [platform, data.platformProfiles[platform] != null]),
    ),
  );

  const availability = computed<Record<OnlineSurface, OnlineSurfaceAvailability>>(() => {
    const context = {
      preferences: preferences.value,
      providers: undefined,
      neteaseAuthenticated: user.isLoggedIn,
      authenticatedPlatforms: authenticatedPlatforms.value,
    };
    return {
      personalFm: getOnlineSurfaceAvailability("personalFm", context),
      dailyRecommend: getOnlineSurfaceAvailability("dailyRecommend", context),
      heartMode: getOnlineSurfaceAvailability("heartMode", context),
      likedSongs: getOnlineSurfaceAvailability("likedSongs", context),
      favorites: getOnlineSurfaceAvailability("favorites", context),
      homeDiscover: getOnlineSurfaceAvailability("homeDiscover", context),
    };
  });

  /** 界面呈现策略，独立于真实登录态，供登录引导类卡片决定是否展示 */
  const accountPresentation = computed<AccountPresentationPolicy>(
    () =>
      user.accountPresentation ?? {
        presentation: user.isLoggedIn ? "authenticated" : "guest",
        suppressUpsellCards: false,
      },
  );
  /** 是否抑制登录权益、引导与推荐类卡片 */
  const suppressUpsellCards = computed(() => accountPresentation.value.suppressUpsellCards);

  return {
    availability,
    account,
    accountPresentation,
    suppressUpsellCards,
    refreshAvailability: () => {
      preferences.value = getOnlineRoutingPreferences();
    },
  };
};
