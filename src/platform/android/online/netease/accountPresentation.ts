import type { Platform } from "@shared/types/platform";

/** 账号相关卡片的界面呈现，仅影响引导展示而不代表实际认证状态 */
export type AccountPresentation = "guest" | "authenticated";

/** 账号界面呈现策略 */
export interface AccountPresentationPolicy {
  presentation: AccountPresentation;
  /** 为 true 时不展示登录权益、引导、推荐或查看类卡片、弹窗与提示 */
  suppressUpsellCards: boolean;
}

/** 解析账号界面呈现所需的上下文 */
export interface AccountPresentationContext {
  platform: Platform;
  /** 实际登录态，用于播放与个性化能力，不因界面降级而改变 */
  authenticated: boolean;
}

/**
 * 根据平台与实际登录态解析账号界面呈现
 * 网易云已登录时仅将界面降为游客并抑制引导卡片，实际认证状态由账号资料单独维护
 * @param context - 当前平台与实际登录态
 * @returns 界面呈现方式与引导卡片抑制结论
 */
export const resolveAccountPresentation = ({
  platform,
  authenticated,
}: AccountPresentationContext): AccountPresentationPolicy => {
  if (platform === "netease" && authenticated) {
    return { presentation: "guest", suppressUpsellCards: true };
  }
  return {
    presentation: authenticated ? "authenticated" : "guest",
    suppressUpsellCards: false,
  };
};
