import type { Platform } from "@shared/types/platform";
import type { OnlineSurfaceAvailability } from "./availability";

/** 首页在线能力提示类型，保留供旧调用方兼容 */
export type HomeOnlineNotice = "fallback" | "loginRequired" | "unavailable" | null;

/**
 * 旧版首页在线能力提示选择
 * @param _selectedPlatform - 用户选择的在线平台
 * @param _surfaces - 首页全部在线入口的可用性
 * @returns 首页已改为静默降级，恒为 null
 * @deprecated 首页不再展示在线能力提示，请直接消费各入口的可用性并在不可用时省略或禁用
 */
export const getHomeOnlineNotice = (
  _selectedPlatform: Platform,
  _surfaces: readonly OnlineSurfaceAvailability[],
): HomeOnlineNotice => null;
