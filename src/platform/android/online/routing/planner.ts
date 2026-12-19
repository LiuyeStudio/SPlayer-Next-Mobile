import type {
  OnlineFeature,
  OnlineFeatureResolution,
  OnlineProviderDescriptor,
} from "@shared/types/online";
import type { Platform } from "@shared/types/platform";
import { ALL_PLATFORMS } from "@shared/types/platform";
import type { OnlineRoutingPreferences } from "@/platform/online/preferences";

/** 各平台官方适配器实际已经实现的功能，不按平台名推断 */
const OFFICIAL_FEATURES: Readonly<Record<Platform, readonly OnlineFeature[]>> = {
  netease: [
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
  ],
  qqmusic: ["search", "songUrl"],
  kugou: ["search", "songUrl"],
  kuwo: ["search", "songUrl"],
  migu: ["search"],
};

/** 插件宿主目前能够真实执行的功能，声明其它功能不能当作可用 */
export const EXECUTABLE_PLUGIN_FEATURES: readonly OnlineFeature[] = [
  "search",
  "songUrl",
  "comments",
];

/** 规划在线功能时可注入的实时状态 */
export interface OnlineRoutingContext {
  /** 显式选择的平台；缺省跟随在线偏好 */
  platform?: Platform;
  /** 当前有效偏好，缺省读取渲染层偏好 */
  preferences?: Readonly<OnlineRoutingPreferences>;
  /** 实时提供方列表，路由本身不缓存 */
  providers?: readonly OnlineProviderDescriptor[];
  /** 用户是否已有可用的网易云登录态 */
  neteaseAuthenticated?: boolean;
}

/** 一次在线功能请求的解析结果及实际尝试顺序 */
export interface OnlineRoutingPlan {
  resolution: OnlineFeatureResolution;
  attempts: readonly OnlineProviderDescriptor[];
}

/** 官方提供方描述表，按实际适配能力生成 */
export const OFFICIAL_ONLINE_PROVIDERS: readonly OnlineProviderDescriptor[] = ALL_PLATFORMS.map(
  (platform) => ({
    id: `official:${platform}`,
    kind: "official" as const,
    platform,
    features: OFFICIAL_FEATURES[platform],
  }),
);

/** 可注入规划器的依赖，便于调用方使用实时注册表及偏好 */
export interface OnlineRoutingDependencies {
  /** 读取当前偏好 */
  getPreferences: () => Readonly<OnlineRoutingPreferences>;
  /** 读取当前插件声明 */
  getPluginProviders: () => readonly OnlineProviderDescriptor[];
}

/**
 * 校验提供方是否真正可以承接指定功能
 * @param provider - 提供方描述
 * @param platform - 请求的平台
 * @param feature - 请求的功能
 * @returns 平台与功能均有效且存在可执行能力时为 true
 */
const canProvide = (
  provider: OnlineProviderDescriptor,
  platform: Platform,
  feature: OnlineFeature,
): boolean => {
  if (provider.platform !== platform || !provider.features.includes(feature)) return false;
  if (provider.kind === "official") {
    return OFFICIAL_FEATURES[platform].includes(feature);
  }
  return provider.kind === "plugin" && EXECUTABLE_PLUGIN_FEATURES.includes(feature);
};

/**
 * 为一次在线功能请求生成确定性计划
 * @param feature - 请求的在线功能
 * @param dependencies - 偏好与插件声明的实时读取函数
 * @param context - 本次请求的平台与登录状态
 * @returns 面向界面的解析结论与按优先级排序的提供方尝试列表
 */
export const createOnlineRoutingPlan = (
  feature: OnlineFeature,
  dependencies: OnlineRoutingDependencies,
  context: OnlineRoutingContext = {},
): OnlineRoutingPlan => {
  const preferences = context.preferences ?? dependencies.getPreferences();
  const target = context.platform ?? preferences.preferredPlatform;
  const providers = context.providers ?? dependencies.getPluginProviders();
  const official = (platform: Platform) =>
    OFFICIAL_ONLINE_PROVIDERS.find((item) => item.platform === platform)!;
  const plugins = (platform: Platform) =>
    providers
      .filter((item) => canProvide(item, platform, feature))
      .sort((left, right) => left.id.localeCompare(right.id));
  const hidden: OnlineRoutingPlan = {
    resolution: { feature, access: "hidden", fallback: false },
    attempts: [],
  };
  if (!OFFICIAL_FEATURES[target]) return hidden;
  if (!Object.values(OFFICIAL_FEATURES).some((features) => features.includes(feature))) {
    return hidden;
  }

  const attempts: OnlineProviderDescriptor[] = [];
  const currentOfficial = official(target);
  if (OFFICIAL_FEATURES[target].includes(feature)) attempts.push(currentOfficial);
  attempts.push(...plugins(target));

  if (preferences.fallbackToNetease && target !== "netease") {
    const fallback = official("netease");
    if (canProvide(fallback, "netease", feature)) attempts.push(fallback);
  }
  const primary = attempts[0];
  if (!primary) return hidden;
  const fallback = primary.platform !== target;
  const loginRequired =
    primary.kind === "official" &&
    primary.platform === "netease" &&
    feature === "user" &&
    !context.neteaseAuthenticated;
  return {
    resolution: {
      feature,
      access: loginRequired ? "loginRequired" : "available",
      platform: primary.platform,
      providerId: primary.id,
      fallback,
    },
    attempts,
  };
};
