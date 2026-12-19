import type { OnlineFeature, OnlineFeatureResolution } from "@shared/types/online";
import { getOnlineRoutingPreferences } from "@/platform/online/preferences";
import { getDeclaredPluginOnlineProviders } from "@/platform/android/plugin-host/onlineCapabilities";
import {
  createOnlineRoutingPlan,
  type OnlineRoutingContext,
  type OnlineRoutingPlan,
} from "./routing/planner";

/** 实时读取偏好和插件声明；调用方不保留过期的提供方快照 */
const dependencies = {
  getPreferences: getOnlineRoutingPreferences,
  getPluginProviders: getDeclaredPluginOnlineProviders,
};

/**
 * 生成一次在线功能请求的完整路由计划
 * @param feature - 在线功能
 * @param context - 可选的平台、登录状态等本次请求条件
 * @returns 解析结论及实际可尝试的提供方顺序
 */
export const planOnlineFeature = (
  feature: OnlineFeature,
  context: OnlineRoutingContext = {},
): OnlineRoutingPlan => createOnlineRoutingPlan(feature, dependencies, context);

/**
 * 解析在线功能的入口状态和实际承接平台
 * @param feature - 在线功能
 * @param context - 可选的平台、登录状态等本次请求条件
 * @returns 面向界面的在线功能解析结论
 */
export const resolveOnlineFeature = (
  feature: OnlineFeature,
  context: OnlineRoutingContext = {},
): OnlineFeatureResolution => planOnlineFeature(feature, context).resolution;
