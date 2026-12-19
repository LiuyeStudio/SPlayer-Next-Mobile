import type { Platform } from "./platform";

/** 原生网页登录返回给应用终态 */
export type PlatformLoginStatus = "success" | "canceled" | "timeout" | "error" | "unsupported";

/** 严禁写入日志或持久化的原因码 */
export type PlatformLoginReason =
  | "completed"
  | "user-canceled"
  | "login-timeout"
  | "webview-unavailable"
  | "navigation-blocked"
  | "credential-missing"
  | "bridge-error"
  | "unsupported-platform";

/** 原生桥接结果，cookie 只允许在内存中回传 */
export interface NativePlatformLoginResult {
  status?: PlatformLoginStatus;
  cookie?: string;
  canceled?: boolean;
  reason?: PlatformLoginReason;
  message?: string;
}

/** 登录流程完成后传给界面的脱敏结果 */
export interface PlatformLoginOutcome {
  platform: Platform;
  status: PlatformLoginStatus;
  reason: PlatformLoginReason;
  /** 仅表示是否能进入账号回传步骤，不包含凭据内容 */
  hasCredential: boolean;
}

/** 原生登录窗口与网页脚本之间的状态消息，仅传原因码与页面阶段 */
export interface PlatformLoginPageMessage {
  type: "splayer-platform-login";
  phase: "ready" | "returning" | "blocked" | "error";
  reason?: PlatformLoginReason;
}

/** 登录流程各阶段的界面反馈，loading 必须伴随明确文案 */
export type PlatformLoginUiStage =
  | "idle"
  | "opening"
  | "awaiting-user"
  | "returning"
  | "verifying"
  | "success"
  | "canceled"
  | "timeout"
  | "error";

/** 把旧版 canceled/cookie 结构兼容转换为统一终态 */
export const normalizeNativePlatformLoginResult = (
  raw: NativePlatformLoginResult | null | undefined,
): NativePlatformLoginResult => {
  if (!raw) return { status: "error", reason: "bridge-error" };
  if (raw.status) return raw;
  if (raw.canceled) return { status: "canceled", reason: "user-canceled" };
  if (typeof raw.cookie === "string" && raw.cookie.trim())
    return { status: "success", reason: "completed", cookie: raw.cookie };
  return { status: "error", reason: "credential-missing" };
};
