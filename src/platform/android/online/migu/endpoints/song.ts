/**
 * 咪咕歌曲详情
 *
 * 官方网页 SDK 按标识长度选择 songId 或 contentId 接口，原始曲目字段由调用方映射
 */

import {
  buildQuery,
  fetchJson,
  PlatformRequestError,
  type PlatformModule,
  type PlatformResponse,
} from "../../http";

/** 公开歌曲资源主机，无需登录 */
const MIGU_RESOURCE_ORIGIN = "https://app.c.nf.migu.cn";

/** 按 songId 查询歌曲详情 */
const SONG_BY_IDS_PATH = "/MIGUM3.0/resource/song/by-songids/v2.0";

/** 按 contentId 查询歌曲详情 */
const SONG_BY_CONTENT_IDS_PATH = "/MIGUM3.0/resource/song/by-contentids/v2.0";

/** 咪咕资源接口成功业务码 */
const SUCCESS_CODE = "000000";

/**
 * 读取非空字符串参数
 * @param value - 原始参数值
 * @returns 去掉首尾空白后的文本，缺失时为空串
 */
export const mgText = (value: unknown): string =>
  typeof value === "string" || typeof value === "number" ? String(value).trim() : "";

/**
 * 查询咪咕原始歌曲详情
 * @param identifier - songId，或长度为 18 的 contentId
 * @returns 状态码、原始响应与曲目数组
 */
export const fetchMgSong = async (
  identifier: string,
): Promise<{ status: number; body: Record<string, unknown>; songs: Record<string, unknown>[] }> => {
  const contentId = identifier.length === 18;
  const query = buildQuery(contentId ? { contentId: identifier } : { songId: identifier });
  const path = contentId ? SONG_BY_CONTENT_IDS_PATH : SONG_BY_IDS_PATH;
  const { status, body } = await fetchJson(`${MIGU_RESOURCE_ORIGIN}${path}?${query}`);
  if (String(body.code ?? "") !== SUCCESS_CODE) {
    const info = mgText(body.info) || "未知原因";
    throw new PlatformRequestError(`咪咕歌曲详情失败：${info}`, status, body);
  }
  const songs = Array.isArray(body.data)
    ? body.data.filter(
        (item): item is Record<string, unknown> => !!item && typeof item === "object",
      )
    : [];
  if (songs.length === 0) {
    throw new PlatformRequestError("咪咕未找到对应歌曲", 404, body);
  }
  return { status, body, songs };
};

/**
 * 获取咪咕歌曲详情
 * @param params - `{ songId, contentId? }`，songId 为曲目 id
 * @returns `{ code: 200, data: rawSongs }`，保留官方原始曲目字段
 */
export const mgSongDetail: PlatformModule = async (params): Promise<PlatformResponse> => {
  const songId = mgText(params.songId ?? params.id);
  const contentId = mgText(params.contentId);
  const identifier = contentId || songId;
  if (!identifier) {
    throw new PlatformRequestError("缺少 songId", 400, { code: "400", info: "songId required" });
  }
  if (contentId && songId) {
    const result = await fetchMgSong(songId);
    const matched = result.songs.find((song) => mgText(song.contentId) === contentId);
    if (!matched) throw new PlatformRequestError("咪咕未找到对应歌曲", 404, result.body);
    return { status: result.status, body: { code: 200, data: [matched] } };
  }
  const result = await fetchMgSong(identifier);
  return { status: result.status, body: { code: 200, data: result.songs } };
};
