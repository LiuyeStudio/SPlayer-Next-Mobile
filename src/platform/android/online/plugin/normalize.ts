/**
 * 插件返回地址的归一化
 *
 * 应用页面跑在 https://localhost，WebView 会把 http 封面当混合内容直接拦掉，
 * 表现为列表与播放器封面空白；插件给出的封面域名不可预知，只能统一升到 https
 */

import { normalizePluginMediaUrl } from "../urlPolicy";

/**
 * 把 http 封面地址升级为 https 并校验安全边界
 * @param value - 插件返回的封面地址
 * @returns 安全的 https 封面地址，非法地址返回 undefined
 */
export const normalizeCoverUrl = (value?: string): string | undefined =>
  normalizePluginMediaUrl(value, { allowHttpUpgrade: true });
