import { getCurrentScope, onScopeDispose, readonly, shallowRef, type Ref } from "vue";
import type { Platform } from "@shared/types/platform";
import {
  getOnlineRoutingPreferences,
  onOnlineRoutingPreferencesChange,
} from "@/platform/online/preferences";

/**
 * 响应式读取当前偏好的在线平台
 *
 * 每次调用独立订阅偏好变更，组件或作用域销毁时自动退订，不修改用户选择
 * @returns 当前偏好的在线平台只读引用
 */
export const usePreferredPlatform = (): Readonly<Ref<Platform>> => {
  const preferredPlatform = shallowRef<Platform>(getOnlineRoutingPreferences().preferredPlatform);
  const stop = onOnlineRoutingPreferencesChange((next) => {
    preferredPlatform.value = next.preferredPlatform;
  });
  if (getCurrentScope()) onScopeDispose(stop);
  return readonly(preferredPlatform);
};
