/**
 * Android 渲染层的音源 API 实现
 *
 * 网易云保留官方接口，四家非网易云平台只由实时就绪且显式声明能力的插件承接
 */

import type { ApiPlatform, ApisApi, ApiCallResponse } from "@shared/types/apis";
import { callNetease } from "./netease/api";
import { NeteaseRequestError } from "./netease/transport";
import { callPluginPlatform } from "./plugin/provider";
import {
  clearPlatformSession,
  openPlatformLogin,
  setPlatformCookie,
  type PlatformLoginFailure,
} from "./platformAuth";

/** 登录接口的失败返回，detail 保留原生或网络侧的原始说明 */
export type LoginFailure = PlatformLoginFailure;

/**
 * 读取插件平台失败响应里的说明
 * @param body - 插件平台返回的响应体
 * @returns 失败说明
 */
const messageOf = (body: unknown): string => {
  const message = (body as { message?: unknown } | null)?.message;
  return typeof message === "string" && message ? message : "插件平台接口调用失败";
};

/**
 * 提取异常的说明文字
 * @param error - 捕获到的异常
 * @returns 说明文字
 */
const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/**
 * 创建 Android 版音源 API
 * @returns 渲染层使用的 ApisApi 实例
 */
export const createOnlineApisApi = (): ApisApi => {
  /**
   * 调用网易云接口并包装成统一响应
   * @param platform - 音源平台
   * @param name - 接口名
   * @param params - 接口参数
   * @returns 与主进程一致的响应包装
   */
  const call = async (
    platform: ApiPlatform,
    name: string,
    params: Record<string, unknown> = {},
  ): Promise<ApiCallResponse> => {
    if (platform !== "netease") {
      const result = await callPluginPlatform(platform, name, params);
      const code = Number((result.body as { code?: unknown } | null)?.code);
      if (result.status < 400 && (Number.isNaN(code) || code === 200)) {
        return { ok: true, status: result.status, body: result.body, data: result.body };
      }
      return {
        ok: false,
        error: messageOf(result.body) || `Android ${platform} 返回错误码 ${code}`,
        status: result.status,
        body: result.body,
      };
    }
    try {
      const result = await callNetease(name, params);
      return { ok: true, status: result.status, body: result.body };
    } catch (error) {
      if (error instanceof NeteaseRequestError) {
        return { ok: false, error: error.message, status: error.status, body: error.body };
      }
      return { ok: false, error: errorMessage(error) };
    }
  };

  /**
   * 清空指定平台的登录态
   *
   * 五个平台的会话都存在插件共享的 OkHttp 持久罐里（插件请求同样 useCookies），
   * 原生 jar 支持按域清理，因此按平台清，退出一个平台不会把其他平台也一起登出。
   * 渲染层的 cookie 镜像只有网易云维护，其余平台没有镜像可清
   * @param platform - 音源平台
   */
  const clearSession = async (platform: ApiPlatform): Promise<void> => {
    await clearPlatformSession(platform);
  };

  /**
   * 打开网易云网页登录
   *
   * 原生打开官方登录页，登录成功后 cookie 直接落到持久罐里，这里同步渲染层的镜像并校验登录态。
   * 校验只在服务端明确答复未登录时判失败，探针本身不可用时交给账号状态接口裁决
   * @param platform - 音源平台
   * @returns 登录是否完成，用户返回时 error 为 canceled
   */
  const openLoginWeb = async (platform: ApiPlatform): Promise<{ ok: true } | LoginFailure> => {
    return openPlatformLogin(platform);
  };

  /**
   * 手动写入 cookie
   * @param platform - 音源平台
   * @param raw - 用户粘贴的 cookie 串
   * @returns 写入结果
   */
  const setCookie = async (
    platform: ApiPlatform,
    raw: string,
  ): Promise<{ ok: true } | LoginFailure> => {
    return setPlatformCookie(platform, raw);
  };

  return { call, clearSession, openLoginWeb, setCookie };
};
