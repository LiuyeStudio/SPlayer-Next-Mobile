/**
 * 酷我歌曲详情、歌词与封面接口
 */

import { kwMusicRidOf } from "@shared/utils/platformIds";
import { fetchJson, PlatformRequestError, type PlatformModule } from "../../http";
import { webTracksOf } from "../normalize";
import { asRecord, pickText, requireParam } from "../params";
import { KUWO_WEB_UA, webGet } from "../web";

/**
 * 从参数中读取纯数字歌曲 rid
 * @param params - 端点参数
 * @param keys - 候选字段名
 * @returns 数字 rid
 */
const songRid = (params: Record<string, unknown>, keys: string[]): string => {
  const rid = kwMusicRidOf(requireParam("rid", ...keys.map((key) => params[key])));
  if (!rid) throw new PlatformRequestError("缺少有效的 rid", 400, { code: 400 });
  return rid;
};

/**
 * 读取官方 openapi 响应并检查业务码
 * @param status - HTTP 状态码
 * @param body - 官方响应体
 * @returns 官方响应体
 */
const ensureOpenApiOk = (
  status: number,
  body: Record<string, unknown>,
): Record<string, unknown> => {
  if (Number(body.code) !== 200) {
    const msg = pickText(body.msg, body.message) || `酷我官方接口返回错误码 ${String(body.code)}`;
    throw new PlatformRequestError(msg, status >= 400 ? status : 502, { code: body.code });
  }
  return body;
};

/**
 * 歌曲详情
 * @param params - rid/id/mid/musicId
 * @returns 官方 data 与额外 tracks/track 统一 Track
 */
export const kwSongDetail: PlatformModule = async (params) => {
  const rid = songRid(params, ["rid", "id", "mid", "musicId", "musicrid"]);
  const { status, body } = await webGet("/api/www/music/musicInfo", { mid: rid });
  const data = asRecord(body.data);
  const tracks = webTracksOf([data]);
  return { status, body: { ...body, tracks, track: tracks[0] } };
};

/**
 * 批量歌曲详情，逐首调用官方单曲接口
 * @param params - rids/ids 逗号分隔
 * @returns 官方单曲 data 数组与统一 tracks
 */
export const kwSongDetails: PlatformModule = async (params) => {
  const rawIds = requireParam("rids", params.rids, params.ids).split(",");
  const rids = rawIds.map((id) => kwMusicRidOf(id.trim())).filter(Boolean);
  if (!rids.length) throw new PlatformRequestError("缺少有效的 rid", 400, { code: 400 });
  const responses = await Promise.all(
    rids.map((rid) => webGet("/api/www/music/musicInfo", { mid: rid })),
  );
  const data = responses.map((response) => response.body.data).filter(Boolean);
  return {
    status: responses[0]?.status ?? 200,
    body: { code: 200, data, tracks: webTracksOf(data) },
  };
};

/**
 * 把官方逐行时间转换为标准 LRC 文本
 * @param lines - 官方 lrclist
 * @returns LRC 文本，没有歌词时为空串
 */
const toLrc = (lines: unknown[]): string => {
  const output: string[] = [];
  for (const item of lines) {
    const line = asRecord(item);
    const lyric = pickText(line.lineLyric);
    const seconds = Number(line.time);
    if (!lyric || !Number.isFinite(seconds) || seconds < 0) continue;
    const centiseconds = Math.round(seconds * 100);
    const minutes = Math.floor(centiseconds / 6000);
    const rest = centiseconds % 6000;
    const secs = Math.floor(rest / 100)
      .toString()
      .padStart(2, "0");
    const fraction = (rest % 100).toString().padStart(2, "0");
    output.push(`[${minutes.toString().padStart(2, "0")}:${secs}.${fraction}]${lyric}`);
  }
  return output.join("\n");
};

/**
 * 歌词，使用官方 HTTPS openapi 匿名接口
 * @param params - rid/id/mid/musicId
 * @returns 官方 lrclist 原始行与额外标准 lrc 文本
 */
export const kwLyric: PlatformModule = async (params) => {
  const rid = songRid(params, ["rid", "id", "mid", "musicId", "musicrid"]);
  const query = new URLSearchParams({ musicId: rid, httpsStatus: "1" });
  const { status, body } = await fetchJson(
    `https://www.kuwo.cn/openapi/v1/www/lyric/getlyric?${query}`,
    { "User-Agent": KUWO_WEB_UA, Referer: "https://www.kuwo.cn/" },
  );
  const checked = ensureOpenApiOk(status, body);
  const data = asRecord(checked.data);
  const lines = Array.isArray(data.lrclist) ? data.lrclist : [];
  return { status, body: { ...checked, lrc: toLrc(lines) } };
};

/**
 * 歌曲封面，复用官方详情返回的封面地址
 * @param params - rid/id/mid 或直接提供官方 pic/url
 * @returns 封面地址
 */
export const kwCover: PlatformModule = async (params) => {
  const direct = pickText(params.pic, params.url, params.cover);
  if (direct) return { status: 200, body: { code: 200, url: direct, pic: direct } };
  const rid = songRid(params, ["rid", "id", "mid", "musicId", "musicrid"]);
  const { status, body } = await webGet("/api/www/music/musicInfo", { mid: rid });
  const data = asRecord(body.data);
  const url = pickText(data.pic, data.albumpic, data.pic120);
  if (!url) throw new PlatformRequestError("酷我官方歌曲详情没有封面", 404, { code: 404 });
  return { status, body: { ...body, url, pic: url, tracks: webTracksOf([data]) } };
};
