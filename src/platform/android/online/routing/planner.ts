import type {
  OnlineFeature,
  OnlineFeatureResolution,
  OnlineProviderDescriptor,
} from "@shared/types/online";
import type { Platform } from "@shared/types/platform";
import { ALL_PLATFORMS } from "@shared/types/platform";
import type { OnlineRoutingPreferences } from "@/platform/online/preferences";
import { PLUGIN_ROUTABLE_FEATURES, type PluginRoutableFeature } from "../plugin/types";
import {
  OFFICIAL_FEATURE_ACCESS,
  OFFICIAL_RECOMMEND_ACCESS,
  OFFICIAL_USER_ACCESS,
  type OfficialFeatureAccess,
  type OfficialRecommendScene,
  type OfficialUserScope,
} from "./capabilities";

/** 官方适配器实际注册的功能 */
const officialFeatures = (platform: Platform): OnlineFeature[] =>
  Object.keys(OFFICIAL_FEATURE_ACCESS[platform]) as OnlineFeature[];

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
  /** 各平台当前是否存在真实登录态；缺省时仅网易云兼容旧的布尔字段 */
  authenticatedPlatforms?: Partial<Record<Platform, boolean>>;
  /** 本次界面场景是否必须是已登录账号，例如个性化 FM */
  requiresAuthentication?: boolean;
  /** 推荐请求的官方业务场景；未注册的场景不会被通用 recommend 能力掩盖 */
  recommendScene?: OfficialRecommendScene;
  /** 账号请求的业务范围；个人资料可用不代表收藏或喜欢列表已接入 */
  userScope?: OfficialUserScope;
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
    features: officialFeatures(platform),
  }),
);

/** 可注入规划器的依赖，便于调用方使用实时注册表及偏好 */
export interface OnlineRoutingDependencies {
  /** 读取当前偏好 */
  getPreferences: () => Readonly<OnlineRoutingPreferences>;
  /** 旧调用方保留的提供方读取器；官方路由不再把第三方插件当兜底 */
  getPluginProviders?: () => readonly OnlineProviderDescriptor[];
}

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
  if (target !== "netease") {
    const supported = (PLUGIN_ROUTABLE_FEATURES as readonly string[]).includes(feature);
    const providers = supported
      ? (context.providers ?? dependencies.getPluginProviders?.() ?? [])
      : [];
    const attempts = providers.filter(
      (provider) =>
        provider.kind === "plugin" &&
        provider.platform === target &&
        provider.features.includes(feature as PluginRoutableFeature),
    );
    const primary = attempts[0];
    if (!primary) {
      return {
        resolution: { feature, access: "hidden", fallback: false },
        attempts: [],
      };
    }
    return {
      resolution: {
        feature,
        access: "available",
        platform: target,
        providerId: primary.id,
        fallback: false,
      },
      attempts,
    };
  }
  let access: OfficialFeatureAccess | undefined;
  if (feature === "recommend") {
    access = context.recommendScene
      ? OFFICIAL_RECOMMEND_ACCESS[target]?.[context.recommendScene]
      : undefined;
  } else if (feature === "user") {
    access = context.userScope ? OFFICIAL_USER_ACCESS[target]?.[context.userScope] : undefined;
  } else {
    access = OFFICIAL_FEATURE_ACCESS[target]?.[feature];
  }
  const attempts = access
    ? OFFICIAL_ONLINE_PROVIDERS.filter((provider) => provider.platform === target)
    : [];
  const primary = attempts[0];
  if (!access || !primary) {
    return {
      resolution: { feature, access: "hidden", fallback: false },
      attempts: [],
    };
  }
  const authenticated =
    context.authenticatedPlatforms?.[target] ??
    (target === "netease" ? context.neteaseAuthenticated === true : false);
  const loginRequired =
    !authenticated && (access === "authenticated" || context.requiresAuthentication === true);
  return {
    resolution: {
      feature,
      access: loginRequired ? "loginRequired" : "available",
      platform: primary.platform,
      providerId: primary.id,
      fallback: false,
    },
    attempts,
  };
};
