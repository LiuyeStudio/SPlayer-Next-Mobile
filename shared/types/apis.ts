/**
 * 主进程音源 API 统一类型
 */

import type { PlatformLoginReason, PlatformLoginStatus } from "./platformLogin";

/** 支持的音源平台 */
export type ApiPlatform = "netease" | "qqmusic" | "kugou" | "kuwo" | "migu";

/** 原生登录失败回传的脱敏终态 */
export interface ApiLoginFailure {
  ok: false;
  error: string;
  detail?: string;
  status?: PlatformLoginStatus;
  reason?: PlatformLoginReason;
  message?: string;
}

/** 通用响应包装 */
export type ApiCallResponse =
  | { ok: true; status?: number; body?: unknown; data?: unknown }
  | { ok: false; error: string; status?: number; body?: unknown };

/** 渲染端统一入口 */
export interface ApisApi {
  /**
   * 调用任意音源接口
   * @param platform 音源平台
   * @param name 接口名
   * @param params 接口参数
   */
  call: (
    platform: ApiPlatform,
    name: string,
    params?: Record<string, unknown>,
  ) => Promise<ApiCallResponse>;
  /**
   * 清空指定平台的登录态
   * @param platform 音源平台
   */
  clearSession: (platform: ApiPlatform) => Promise<void>;
  /**
   * 打开官方网页登录
   * @param platform 音源平台
   * @returns 登录成功 `{ ok: true }`；失败回传稳定错误码、诊断说明及原生可选的脱敏终态
   */
  openLoginWeb: (platform: ApiPlatform) => Promise<{ ok: true } | ApiLoginFailure>;
  /**
   * 手动写入 cookie 登录
   * @param platform 音源平台
   * @param cookie 形如 `MUSIC_U=xxx; __csrf=yyy` 的 cookie 字符串
   * @returns 保存、原生持久罐确认或官方资料验证结果
   */
  setCookie: (platform: ApiPlatform, cookie: string) => Promise<{ ok: true } | ApiLoginFailure>;
}
