import type { PlatformLoginFeedback } from "@/apis/login/platform";
import { LOGIN_ERROR, loginErrorKey } from "@/platform/android/online/login-errors";

/** 登录失败反馈对应的界面阶段 */
export type PlatformLoginNoticeStage = "canceled" | "timeout" | "error";

/** 本地化的登录失败提示描述 */
export interface PlatformLoginFailureDescription {
  stage: PlatformLoginNoticeStage;
  textKey: string;
  params: Record<string, string>;
  nativeMessage: string;
}

/**
 * 把原生脱敏文案整理为可展示的单行文本
 * @param value - 原生或适配器提供的展示文案
 * @returns 空白折叠且限长后的文本
 */
export const sanitizePlatformLoginMessage = (value: unknown): string =>
  String(value ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 160);

/**
 * 将登录失败反馈映射为界面阶段、本地化键和脱敏补充文案
 *
 * 原生终态优先于旧错误码，原生 message 仅作为补充说明展示
 * @param feedback - 适配器或原生返回的失败结果
 * @param platformName - 当前平台的本地化名称
 * @returns 界面阶段、本地化提示键与脱敏文案
 */
export const describePlatformLoginFailure = (
  feedback: PlatformLoginFeedback,
  platformName: string,
): PlatformLoginFailureDescription => {
  const nativeMessage = sanitizePlatformLoginMessage(feedback.message);
  const result = (
    stage: PlatformLoginNoticeStage,
    textKey: string,
    params: Record<string, string> = {},
  ): PlatformLoginFailureDescription => ({ stage, textKey, params, nativeMessage });
  if (feedback.status === "canceled") {
    return result("canceled", "settings.platformLogin.notice.canceled");
  }
  if (feedback.status === "timeout") {
    return result("timeout", "settings.platformLogin.notice.timeout");
  }
  const legacy = !feedback.status;
  if (legacy && (feedback.reason === "user-canceled" || feedback.error === LOGIN_ERROR.canceled)) {
    return result("canceled", "settings.platformLogin.notice.canceled");
  }
  if (legacy && feedback.reason === "login-timeout") {
    return result("timeout", "settings.platformLogin.notice.timeout");
  }
  switch (feedback.reason) {
    case "webview-unavailable":
      return result("error", "settings.platformLogin.notice.webviewUnavailable");
    case "navigation-blocked":
      return result("error", "settings.platformLogin.notice.navigationBlocked");
    case "bridge-error":
      return result("error", "settings.platformLogin.notice.bridgeError");
    case "unsupported-platform":
      return result("error", "login.errorUnsupported");
    case "credential-missing":
      return result("error", "login.errorNoCredential");
    default:
      break;
  }
  if (
    feedback.status === "unsupported" ||
    feedback.error === LOGIN_ERROR.unsupported ||
    feedback.error === LOGIN_ERROR.noCredential ||
    feedback.error === LOGIN_ERROR.network
  ) {
    const key = loginErrorKey(feedback.error ?? "");
    return result(
      "error",
      feedback.status === "unsupported" ? "login.errorUnsupported" : key || "login.errorNetwork",
    );
  }
  if (feedback.error === LOGIN_ERROR.storage || feedback.error === LOGIN_ERROR.verifyFailed) {
    return result("error", loginErrorKey(feedback.error) || "login.errorNetwork");
  }
  return result("error", "settings.platformLogin.toast.loginFailed", { name: platformName });
};
