/**
 * 酷我端点共用的参数读取与分页换算
 */

import { PlatformRequestError } from "../http";

/**
 * 读取第一个非空参数并转为字符串
 * @param values - 候选参数值
 * @returns 参数文本，全部为空时为空串
 */
export const pickText = (...values: unknown[]): string => {
  for (const value of values) {
    if (value === undefined || value === null) continue;
    const text = String(value).trim();
    if (text) return text;
  }
  return "";
};

/**
 * 读取必填参数，缺失时抛出平台错误
 * @param label - 参数名
 * @param values - 候选参数值
 * @returns 非空参数文本
 */
export const requireParam = (label: string, ...values: unknown[]): string => {
  const value = pickText(...values);
  if (!value) {
    throw new PlatformRequestError(`缺少参数 ${label}`, 400, {
      code: 400,
      message: `缺少参数 ${label}`,
    });
  }
  return value;
};

/**
 * 把参数转为正整数
 * @param value - 原始参数
 * @param fallback - 缺失或无效时的默认值
 * @returns 正整数
 */
export const positiveInt = (value: unknown, fallback: number): number => {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 1) return fallback;
  return Math.floor(parsed);
};

/**
 * 读取官方分页参数，页码从 1 开始
 * @param params - 端点参数，支持 pn/offset 与 rn/limit/pageSize
 * @param fallbackSize - 缺省每页数量
 * @returns 官方 pn 与 rn
 */
export const pageOf = (
  params: Record<string, unknown>,
  fallbackSize = 30,
): { pn: number; rn: number } => {
  const rn = positiveInt(params.rn ?? params.limit ?? params.pageSize, fallbackSize);
  const explicitPage = params.pn ?? params.page;
  if (explicitPage !== undefined) return { pn: positiveInt(explicitPage, 1), rn };
  const offset = Number(params.offset);
  if (Number.isFinite(offset) && offset >= 0) return { pn: Math.floor(offset / rn) + 1, rn };
  return { pn: 1, rn };
};

/**
 * 判断值是否为普通对象
 * @param value - 待判断的值
 * @returns 是否为非数组对象
 */
export const asRecord = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};

/**
 * 判断值是否为对象数组
 * @param value - 待判断的值
 * @returns 对象数组，不符合时为空数组
 */
export const asRecords = (value: unknown): Record<string, unknown>[] =>
  Array.isArray(value)
    ? value.filter((item): item is Record<string, unknown> => !!item && typeof item === "object")
    : [];
