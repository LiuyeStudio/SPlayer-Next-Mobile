import type { OnlineFeature, OnlineProviderDescriptor } from "@shared/types/online";
import type { Platform } from "@shared/types/platform";
import {
  getOnlineRoutingPreferences,
  type OnlineRoutingPreferences,
} from "@/platform/online/preferences";
import { getDeclaredPluginOnlineProviders } from "@/platform/android/plugin-host/onlineCapabilities";
import type { OfficialRecommendScene, OfficialUserScope } from "./routing/capabilities";
import { createOnlineRoutingPlan } from "./routing/planner";

/** 首页与账号内容页实际消费的在线能力；播放与搜索仍按曲目来源和搜索页单独路由 */
export type OnlineSurface =
  "personalFm" | "dailyRecommend" | "heartMode" | "likedSongs" | "favorites" | "homeDiscover";

/** 本次界面解析依赖的路由能力、个性化入口所需的登录态 */
interface OnlineSurfaceSpec {
  feature: OnlineFeature;
  recommendScene?: OfficialRecommendScene;
  userScope?: OfficialUserScope;
}

const SURFACE_SPECS: Readonly<Record<OnlineSurface, OnlineSurfaceSpec>> = {
  personalFm: {
    feature: "recommend",
    recommendScene: "personalFm",
  },
  dailyRecommend: {
    feature: "recommend",
    recommendScene: "daily",
  },
  heartMode: {
    feature: "recommend",
    recommendScene: "heart",
  },
  likedSongs: { feature: "user", userScope: "likedSongs" },
  favorites: { feature: "user", userScope: "favorites" },
  homeDiscover: {
    feature: "recommend",
    recommendScene: "home",
  },
};

/** 界面可消费的入口状态；available 表示已有真实提供方与可用账号 */
export type OnlineSurfaceState = "available" | "loginRequired" | "unavailable";

/** 在线入口解析依赖；缺省读取实时偏好与插件声明 */
export interface OnlineSurfaceContext {
  preferences?: Readonly<OnlineRoutingPreferences>;
  providers?: readonly OnlineProviderDescriptor[];
  /** 当前是否有可用的网易云登录态，用于校验兜底与个性化接口 */
  neteaseAuthenticated?: boolean;
  /** 各平台已同步的真实登录态 */
  authenticatedPlatforms?: Partial<Record<Platform, boolean>>;
}

/** 单个入口的解析结论，不包含界面文案 */
export interface OnlineSurfaceAvailability {
  surface: OnlineSurface;
  state: OnlineSurfaceState;
  /** 当前用户选择的平台 */
  selectedPlatform: Platform;
  /** 实际承接的底层能力，仅 available / loginRequired 且存在候选时提供 */
  feature?: OnlineFeature;
  providerPlatform?: Platform;
  providerId?: string;
  /** 是否由当前平台之外的网易云兜底承接 */
  fallback: boolean;
  /** 需要补充登录的账号平台；仅 loginRequired 时提供 */
  loginPlatform?: Platform;
}

/**
 * 解析首页等界面入口能否由所选平台或网易云兜底真实承接
 * @param surface - 界面入口
 * @param context - 当前偏好、提供方与网易云登录态
 * @returns 可展示、需要登录或不可用的明确结论
 */
export const getOnlineSurfaceAvailability = (
  surface: OnlineSurface,
  context: OnlineSurfaceContext = {},
): OnlineSurfaceAvailability => {
  const preferences = context.preferences ?? getOnlineRoutingPreferences();
  const providers = context.providers ?? getDeclaredPluginOnlineProviders();
  const selectedPlatform = preferences.preferredPlatform;
  const spec = SURFACE_SPECS[surface];
  const plan = createOnlineRoutingPlan(
    spec.feature,
    { getPreferences: () => preferences, getPluginProviders: () => providers },
    {
      platform: selectedPlatform,
      preferences,
      providers,
      neteaseAuthenticated: context.neteaseAuthenticated === true,
      authenticatedPlatforms: context.authenticatedPlatforms,
      recommendScene: spec.recommendScene,
      userScope: spec.userScope,
    },
  );
  const resolution = plan.resolution;
  const base = { surface, selectedPlatform, feature: spec.feature };
  if (resolution.access === "hidden" || !resolution.platform) {
    return { ...base, state: "unavailable", fallback: false };
  }
  const provider = {
    ...base,
    providerPlatform: resolution.platform,
    providerId: resolution.providerId,
    fallback: resolution.fallback,
  };
  if (resolution.access === "loginRequired") {
    return {
      ...provider,
      state: "loginRequired",
      loginPlatform: resolution.platform,
    };
  }
  return { ...provider, state: "available" };
};
