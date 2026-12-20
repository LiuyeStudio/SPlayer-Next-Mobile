/**
 * 插件响应地址清洗
 *
 * 官方结构里的封面、头像、播放地址与评论链接都可能被 WebView 或原生层消费，
 * 入站时统一按字段语义清洗，失败字段直接丢弃而不是原样透传
 */

import { normalizePluginMediaUrl } from "../urlPolicy";
import type { PluginRoutableFeature } from "./types";

/** 显式协议或协议相对地址，任何字符串字段出现都需要校验 */
const URL_LIKE_PATTERN = /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i;

/** 被 UI 或播放器当作地址读取的字段名（小写） */
const URL_FIELD_NAMES = new Set([
  "url",
  "src",
  "uri",
  "href",
  "link",
  "playurl",
  "play_url",
  "musicurl",
  "music_url",
  "audiourl",
  "audio_url",
  "songurl",
  "song_url",
  "backupurl",
  "backup_url",
  "cover",
  "coverurl",
  "cover_url",
  "img",
  "imgurl",
  "img_url",
  "pic",
  "picurl",
  "pic_url",
  "picture",
  "pictureurl",
  "picture_url",
  "image",
  "imageurl",
  "image_url",
  "avatar",
  "avatarurl",
  "avatar_url",
  "icon",
  "iconurl",
  "icon_url",
  "banner",
  "bannerurl",
  "banner_url",
  "poster",
  "posterurl",
  "poster_url",
  "background",
  "bg",
  "bgurl",
  "thumb",
  "thumburl",
  "thumb_url",
  "preview",
  "previewurl",
  "preview_url",
  "weburl",
  "web_url",
  "shareurl",
  "share_url",
  "sourceurl",
  "source_url",
]);

/** songUrl 响应中真正可用于播放的字段名（小写） */
const PLAYBACK_URL_KEYS = new Set([
  "url",
  "src",
  "uri",
  "playurl",
  "play_url",
  "musicurl",
  "music_url",
  "audiourl",
  "audio_url",
  "songurl",
  "song_url",
  "backupurl",
  "backup_url",
]);

/**
 * 清洗一个字符串值
 * @param value - 原始字符串
 * @param upgradeHttp - 是否允许把公网 http 升级为 https
 * @param urlField - 该字段是否按地址语义处理
 * @returns 安全值，非法地址返回 undefined
 */
const sanitizeString = (
  value: string,
  upgradeHttp: boolean,
  urlField: boolean,
): string | undefined => {
  const trimmed = value.trim();
  if (urlField || URL_LIKE_PATTERN.test(trimmed)) {
    return normalizePluginMediaUrl(trimmed, { allowHttpUpgrade: upgradeHttp });
  }
  return value;
};

/**
 * 递归清洗响应主体中的地址
 * @param value - 当前节点
 * @param upgradeHttp - 是否允许 http 升级（songUrl 不允许）
 * @param urlField - 当前节点是否处于地址字段下
 * @returns 清洗后的节点
 */
const sanitizeValue = (value: unknown, upgradeHttp: boolean, urlField = false): unknown => {
  if (typeof value === "string") return sanitizeString(value, upgradeHttp, urlField);
  if (Array.isArray(value)) {
    return value
      .map((item) => sanitizeValue(item, upgradeHttp, urlField))
      .filter((item) => item !== undefined);
  }
  if (!value || typeof value !== "object") return value;
  const result: Record<string, unknown> = {};
  for (const [key, child] of Object.entries(value)) {
    const cleaned = sanitizeValue(child, upgradeHttp, URL_FIELD_NAMES.has(key.toLowerCase()));
    if (cleaned !== undefined) result[key] = cleaned;
  }
  return result;
};

/**
 * 清洗插件返回主体，确保地址可安全消费
 * @param body - 插件返回主体
 * @param feature - 当前在线能力
 * @returns 清洗后的主体；songUrl 不把 http 播放地址升级后放行
 */
export const sanitizePluginPayload = (body: unknown, feature: PluginRoutableFeature): unknown =>
  sanitizeValue(body, feature !== "songUrl");

/**
 * 判断值内是否存在可用的播放地址
 * @param value - 已清洗的节点
 * @returns 是否存在合法播放地址
 */
const hasUrlString = (value: unknown): boolean => {
  if (typeof value === "string") return normalizePluginMediaUrl(value) !== undefined;
  if (Array.isArray(value)) return value.some(hasUrlString);
  if (!value || typeof value !== "object") return false;
  return Object.values(value).some(hasUrlString);
};

/**
 * 只在播放地址字段语义下查找可用地址
 * @param value - 当前节点
 * @param playbackContext - 当前节点是否处于播放地址字段下
 * @returns 是否存在合法播放地址
 */
const hasPlayableValue = (value: unknown, playbackContext: boolean): boolean => {
  if (typeof value === "string") {
    return playbackContext && normalizePluginMediaUrl(value) !== undefined;
  }
  if (Array.isArray(value)) return value.some((item) => hasPlayableValue(item, playbackContext));
  if (!value || typeof value !== "object") return false;
  return Object.entries(value).some(([key, child]) =>
    PLAYBACK_URL_KEYS.has(key.toLowerCase()) ? hasUrlString(child) : hasPlayableValue(child, false),
  );
};

/**
 * 判断 songUrl 主体是否仍包含合法播放地址
 * @param value - 已清洗的主体
 * @returns 是否可用于播放
 */
export const hasPlayableUrl = (value: unknown): boolean => {
  return hasPlayableValue(value, true);
};
