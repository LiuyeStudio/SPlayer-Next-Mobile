import { computed, onScopeDispose, ref } from "vue";
import { onOnlineRoutingPreferencesChange } from "@/platform/online/preferences";
import { getOnlineRoutingPreferences } from "@/platform/online/preferences";
import { useCurrentPlatformAccount } from "@/composables/useCurrentPlatformAccount";
import { useUserStore } from "@/stores/user";
import {
  getOnlineSurfaceAvailability,
  type OnlineSurface,
  type OnlineSurfaceAvailability,
} from "@/platform/android/online/availability";

/**
 * 响应式解析首页与账号内容页的真实在线入口
 * @returns 全部入口的可用性、当前平台账号资料与主动刷新方法
 */
export const useOnlineFeatures = () => {
  const account = useCurrentPlatformAccount();
  const user = useUserStore();
  const preferences = ref(getOnlineRoutingPreferences());
  const unsubscribe = onOnlineRoutingPreferencesChange((next) => {
    preferences.value = next;
  });
  onScopeDispose(unsubscribe);

  const availability = computed<Record<OnlineSurface, OnlineSurfaceAvailability>>(() => {
    const context = {
      preferences: preferences.value,
      providers: undefined,
      neteaseAuthenticated: user.isLoggedIn,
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

  return {
    availability,
    account,
    refreshAvailability: () => {
      preferences.value = getOnlineRoutingPreferences();
    },
  };
};
