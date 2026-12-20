/**
 * 会话侧的 cookie 镜像与设备标识
 *
 * Cookie 由原生 OkHttp 的持久化 CookieJar 真正持有并自动回放，这里只做内存只读镜像：
 * weapi 需要 __csrf、eapi 需要把 MUSIC_U / NMTID 等塞进加密体，而 jar 不提供读取接口，
 * 因此登录或响应同步后保留白名单副本，并在首次发请求前从原生受控接口恢复
 */

import { httpPlugin } from "../../plugins/http";
import { BASE62 } from "./config";

/** 设备 ID 的 localStorage 键 */
const DEVICE_ID_KEY = "splayer.android.netease.deviceId";
/** 匿名用户标识的 localStorage 键 */
const NUID_KEY = "splayer.android.netease.nuid";
/** 旧版本明文 cookie 镜像的 localStorage 键，仅用于升级时清除 */
const LEGACY_COOKIE_KEY = "splayer.android.netease.cookies";

/** 镜像只保留请求加密所需的会话字段 */
const MIRROR_COOKIE_NAMES = new Set(["MUSIC_U", "MUSIC_A", "NMTID", "__csrf"]);

/** 单个镜像值的最大字符数，超长响应直接忽略 */
const MAX_COOKIE_VALUE_LENGTH = 4096;

/** cookie 内存镜像 */
const cookieMirror = new Map<string, string>();
/** 是否已从原生持久罐恢复过镜像 */
let hydrated = false;
/** 进行中的恢复请求，避免并发重复读取原生罐 */
let hydration: Promise<void> | null = null;
/** 清理代际，保证清理期间返回的旧恢复结果不会重新写回镜像 */
let mirrorGeneration = 0;

/**
 * 删除旧版本落盘的明文 cookie 镜像
 */
const removeLegacyMirror = (): void => {
  try {
    if (typeof localStorage !== "undefined") localStorage.removeItem(LEGACY_COOKIE_KEY);
  } catch {
    // 本地存储不可用时没有旧镜像可清
  }
};

removeLegacyMirror();

/**
 * 从 localStorage 读取，缺失时生成并写回
 * @param key - 存储键
 * @param create - 缺省值的生成函数
 * @returns 存储值
 */
const readOrCreate = (key: string, create: () => string): string => {
  const stored = localStorage.getItem(key);
  if (stored) {
    return stored;
  }
  const created = create();
  localStorage.setItem(key, created);
  return created;
};

/**
 * 生成指定长度的小写十六进制串
 * @param length - 字符数
 * @returns 十六进制串
 */
export const randomHex = (length: number): string => {
  const bytes = new Uint8Array(Math.ceil(length / 2));
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0"))
    .join("")
    .slice(0, length);
};

/**
 * 从 BASE62 中随机取若干字符
 * @param length - 字符数
 * @returns 随机串
 */
export const randomBase62 = (length: number): string => {
  const indices = new Uint8Array(length);
  crypto.getRandomValues(indices);
  return Array.from(indices, (index) => BASE62[index % BASE62.length]).join("");
};

/**
 * 生成小写字母串，用于 WNMCID
 * @param length - 字符数
 * @returns 随机小写字母
 */
export const randomLetters = (length: number): string => {
  const indices = new Uint8Array(length);
  crypto.getRandomValues(indices);
  return Array.from(indices, (index) => String.fromCharCode(97 + (index % 26))).join("");
};

/**
 * 取设备 ID，首次调用生成后长期保持不变
 * @returns 32 位十六进制设备 ID
 */
export const getDeviceId = (): string => readOrCreate(DEVICE_ID_KEY, () => randomHex(32));

/**
 * 取 _ntes_nuid，首次调用生成后长期保持不变
 * @returns 32 位十六进制标识
 */
export const getNuid = (): string => readOrCreate(NUID_KEY, () => randomHex(32));

/**
 * 取镜像里的 cookie 值
 * @param name - cookie 名
 * @returns cookie 值，不存在时为空串
 */
export const getCookie = (name: string): string => cookieMirror.get(name) ?? "";

/**
 * 取镜像里全部 cookie
 * @returns cookie 名值对
 */
export const getCookies = (): Record<string, string> => Object.fromEntries(cookieMirror);

/**
 * 从原生持久罐恢复白名单 cookie 到内存镜像
 *
 * 只恢复一次；清理期间返回的旧结果会被代际检查丢弃
 * @returns 恢复完成后的 Promise，原生读取失败不会阻断当前请求
 */
export const hydrateCookieMirror = (): Promise<void> => {
  if (hydrated) return Promise.resolve();
  if (hydration) return hydration;
  const generation = mirrorGeneration;
  const task = (async () => {
    await Promise.resolve();
    try {
      removeLegacyMirror();
      if (typeof httpPlugin.getPlatformCookies !== "function") {
        hydrated = true;
        return;
      }
      const result = await httpPlugin.getPlatformCookies({ platform: "netease" });
      if (generation !== mirrorGeneration) return;
      if (!result.canceled && result.cookie) {
        syncCookieMirror(result.cookie.split(";"));
      }
      hydrated = true;
    } catch {
      // 原生读取失败时保留内存镜像，下次请求重试
    }
  })();
  hydration = task;
  void task.then(() => {
    if (hydration === task) hydration = null;
  });
  return task;
};

/**
 * 把响应里的 set-cookie 行同步到镜像
 *
 * 仅保留白名单字段并限制单值长度；Max-Age 为 0 或负数表示服务端删除该 cookie
 * @param setCookie - 响应的 set-cookie 原始行
 */
export const syncCookieMirror = (setCookie: string[]): void => {
  if (setCookie.length === 0) return;
  for (const line of setCookie) {
    const [pair, ...attributes] = line.split(";");
    const separator = pair.indexOf("=");
    if (separator <= 0) continue;
    const name = pair.slice(0, separator).trim();
    if (!MIRROR_COOKIE_NAMES.has(name)) continue;
    const rawValue = pair.slice(separator + 1).trim();
    const value =
      rawValue.length >= 2 && rawValue.startsWith('"') && rawValue.endsWith('"')
        ? rawValue.slice(1, -1)
        : rawValue;
    const maxAge = attributes.find((attribute) => /^\s*max-age=/i.test(attribute));
    const expired = maxAge !== undefined && Number(maxAge.split("=")[1]) <= 0;
    if (expired || value === "") {
      cookieMirror.delete(name);
      continue;
    }
    if (value.length > MAX_COOKIE_VALUE_LENGTH) continue;
    cookieMirror.set(name, value);
  }
};

/**
 * 清空 cookie 镜像并作废进行中的恢复，原生 jar 由调用方负责清理
 */
export const clearCookieMirror = (): void => {
  mirrorGeneration += 1;
  hydrated = false;
  hydration = null;
  cookieMirror.clear();
  removeLegacyMirror();
};

/**
 * 生成 eapi 请求头里的 requestId
 * @returns 时间戳加四位随机数的标识
 */
export const nextRequestId = (): string => `${Date.now()}_${randomHex(2)}`;
