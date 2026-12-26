import type { NativePlatformLoginResult } from "@shared/types/platformLogin";
import { registerNativePlugin } from "../native";

/** 跨域请求选项 */
export interface HttpRequestOptions {
  /** 目标地址 */
  url: string;
  /** 请求方法 */
  method?: "GET" | "POST" | "PUT" | "DELETE" | "HEAD";
  /** 请求头 */
  headers?: Record<string, string>;
  /** 请求体，JSON 或表单字符串 */
  body?: string | null;
  /** 超时毫秒，缺省 20 秒 */
  timeoutMs?: number;
  /** 是否复用持久 cookie 罐 */
  useCookies?: boolean;
  /** 响应体以文件形式落盘，避免大响应占用内存 */
  saveTo?: { filename: string; suffix?: string } | null;
}

/** 二进制上传选项，字节从本地文档流式送出 */
export interface HttpUploadOptions {
  /** 目标地址 */
  url: string;
  /** 请求头，含 x-nos-token / Content-MD5 / Content-Type */
  headers?: Record<string, string>;
  /** 本地文档地址，content:// 或 file:// */
  uri: string;
  /** 上传项标识，进度事件据此回传 */
  uploadId?: string;
  /** 超时毫秒，缺省 30 分钟 */
  timeoutMs?: number;
}

/** 二进制上传结果 */
export interface HttpUploadResult {
  /** HTTP 状态码 */
  status: number;
  /** 响应体文本 */
  body: string;
  /** 重定向后的最终地址 */
  finalUrl: string;
}

/** 跨域请求结果 */
export interface HttpResponse {
  /** HTTP 状态码 */
  status: number;
  /** 响应头，键统一小写 */
  headers: Record<string, string>;
  /** 响应体，二进制请求时为空串 */
  body: string;
  /** 落盘路径，仅在 `saveTo` 时返回 */
  savedPath: string | null;
  /** 重定向后的最终地址 */
  finalUrl: string;
}

/** 网易云网页登录结果，取消时只有 canceled */
export interface NeteaseLoginResult {
  /** 登录成功后取到的 cookie 串 */
  cookie?: string;
  /** 用户中途返回 */
  canceled?: boolean;
}

/** 原生 HTTP 插件接口，绕过 WebView 的 CORS 限制 */
export interface SplayerHttpPlugin {
  /** 发起请求 */
  request: (options: HttpRequestOptions) => Promise<HttpResponse>;
  /** 把本地文档以二进制流上传到指定地址，途中推送 uploadProgress 事件 */
  uploadFile: (options: HttpUploadOptions) => Promise<HttpUploadResult>;
  /** 清空 cookie 罐中的指定域，缺省清空全部 */
  clearCookies: (options?: { domain?: string }) => Promise<void>;
  /** 把 cookie 串写入原生持久 cookie 罐 */
  setCookies: (options: { url: string; cookie: string }) => Promise<void>;
  /** 打开网易云网页登录页，登录完成后回传 cookie */
  openNeteaseLogin: () => Promise<NeteaseLoginResult>;
  /** 打开指定平台的官方网页登录页，回传终态、原因码与仅在内存中保留的 cookie */
  openPlatformLogin?: (options: { platform: string }) => Promise<NativePlatformLoginResult>;
  /** 仅清除目标平台在系统 WebView 中的登录域 */
  clearPlatformSession?: (options: { platform: string }) => Promise<void>;
  /** 把手动 cookie 挂到目标平台的官方基础域 */
  setPlatformCookies?: (options: { platform: string; cookie: string }) => Promise<void>;
  /** 读取目标平台持久罐中的有效 cookie，终态字段与网页登录保持一致 */
  getPlatformCookies?: (options: { platform: string }) => Promise<NativePlatformLoginResult>;
}

/** 原生 HTTP 代理，所有流媒体与在线平台请求走此通道 */
export const httpPlugin = registerNativePlugin<SplayerHttpPlugin>("SplayerHttp");

/**
 * 以 JSON 解析响应
 * @param options - 请求选项
 * @returns 解析后的数据
 */
export const requestJson = async <T>(options: HttpRequestOptions): Promise<T> =>
  JSON.parse((await httpPlugin.request(options)).body) as T;

/**
 * 以文本获取响应
 * @param options - 请求选项
 * @returns 响应文本
 */
export const requestText = async (options: HttpRequestOptions): Promise<string> =>
  (await httpPlugin.request(options)).body;
