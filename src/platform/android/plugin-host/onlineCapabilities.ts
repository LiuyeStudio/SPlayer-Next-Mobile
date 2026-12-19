/**
 * 插件声明的在线平台能力查询
 *
 * 只读取注册表实时状态，不缓存声明；禁用、失败、卸载或重载中的插件不会提供在线能力
 */

import type { OnlineFeature, OnlineProviderDescriptor } from "@shared/types/online";
import { isPlatform, type Platform } from "@shared/types/platform";
import { isOnlineFeature, normalizeOnlineCapabilities } from "./online-capability";
import { getPluginRuntime, listPlugins, onPluginStatus } from "./registry";

/** 在线能力订阅回调 */
type OnlineProviderListener = (providers: readonly OnlineProviderDescriptor[]) => void;

const providerListeners = new Set<OnlineProviderListener>();

/** 上一次广播的提供方签名，用于过滤与在线能力无关的状态变化 */
let lastProviderSignature: string | null = null;

/**
 * 实时汇总当前已启用且就绪的插件在线能力
 * @returns 按 id 升序排列的提供方描述，未声明或声明非法时不产生条目
 */
export const getDeclaredPluginOnlineProviders = (): OnlineProviderDescriptor[] => {
  const providers: OnlineProviderDescriptor[] = [];
  for (const info of listPlugins()) {
    if (!info.enabled || info.status.state !== "ready") continue;
    for (const capability of normalizeOnlineCapabilities(info.status.onlineCapabilities)) {
      providers.push({
        id: `plugin:${info.manifest.id}:${capability.platform}`,
        kind: "plugin",
        platform: capability.platform,
        features: capability.features,
      });
    }
  }
  return providers.sort((left, right) => (left.id < right.id ? -1 : left.id > right.id ? 1 : 0));
};

/**
 * 判断插件当前是否声明了指定平台功能
 * @param pluginId - 插件 id
 * @param platform - 在线平台
 * @param feature - 在线功能
 * @returns 插件已启用、就绪且声明了该功能时为 true
 */
export const supportsDeclaredPluginCapability = (
  pluginId: string,
  platform: Platform,
  feature: OnlineFeature,
): boolean => {
  if (typeof pluginId !== "string" || !isPlatform(platform) || !isOnlineFeature(feature)) {
    return false;
  }
  const runtime = getPluginRuntime(pluginId);
  if (!runtime || !runtime.enabled || runtime.status.state !== "ready") return false;
  return normalizeOnlineCapabilities(runtime.status.onlineCapabilities).some(
    (capability) => capability.platform === platform && capability.features.includes(feature),
  );
};

/**
 * 广播在线提供方变化，仅当有效列表与上次广播不同才通知
 */
const notifyProviderListeners = (): void => {
  if (providerListeners.size === 0) {
    lastProviderSignature = null;
    return;
  }
  const providers = getDeclaredPluginOnlineProviders();
  const signature = providers
    .map((provider) => `${provider.id}=${provider.features.join(",")}`)
    .join("|");
  if (signature === lastProviderSignature) return;
  lastProviderSignature = signature;
  for (const listener of [...providerListeners]) {
    try {
      listener(providers);
    } catch (error) {
      console.warn("[plugins] 在线能力订阅者异常", error);
    }
  }
};

onPluginStatus(() => notifyProviderListeners());

/**
 * 订阅插件在线提供方变化
 * @param listener - 收到最新提供方列表的回调
 * @returns 取消订阅函数
 */
export const onDeclaredPluginOnlineProvidersChange = (
  listener: OnlineProviderListener,
): (() => void) => {
  providerListeners.add(listener);
  // 新订阅者尚未持有当前列表，下一次状态事件需要重新广播一次
  lastProviderSignature = null;
  return () => {
    providerListeners.delete(listener);
    if (providerListeners.size === 0) lastProviderSignature = null;
  };
};
