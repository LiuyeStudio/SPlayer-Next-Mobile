/**
 * 咪咕播放取址
 *
 * listenSong.do 以 302 给出带签名的音频直链，原生请求透传最终地址；
 * 匿名会话实测只签发 128k MP3，因此质量字段按实际结果返回，不沿用请求档位
 */

import { httpPlugin } from "../../../plugins/http";
import { buildQuery, MOBILE_UA, PlatformRequestError, type PlatformModule } from "../../http";
import { fetchMgSong, mgText } from "./song";

/** 取址接口主机 */
const MIGU_LISTEN_ORIGIN = "https://app.c.nf.migu.cn";

/** 取址接口路径 */
const MIGU_LISTEN_PATH = "/MIGUM2.0/v1.0/content/sub/listenSong.do";

/** 与公开取址实测一致的原生客户端标识 */
const LISTEN_CLIENT = {
  netType: "00",
  ua: "Android_migu",
  version: "6.9.7",
  channel: "0146921",
  cpid: "0146921",
  contentType: "2",
  resourceType: "2",
};

/** 匿名会话实际可取得的档位 */
const ANONYMOUS_QUALITY = "128k";

/**
 * 判断请求档位是否就是匿名实际可取得的档位
 * @param level - 渲染层音质偏好
 * @returns 是否无需标记降档
 */
const isBaseQuality = (level: string): boolean =>
  ["", "lq", "sq", ANONYMOUS_QUALITY].includes(level.toLowerCase());

/**
 * 取咪咕播放直链
 * @param params - `{ songId, contentId?, copyrightId?, level? }`
 * @returns `{ code: 200, data: { url, quality, format, isFallback } }`
 */
export const mgSongUrl: PlatformModule = async (params) => {
  const songId = mgText(params.songId ?? params.id);
  let contentId = mgText(params.contentId);
  let copyrightId = mgText(params.copyrightId ?? params.extId);
  let rawSong: Record<string, unknown> | undefined;

  if ((!contentId || !copyrightId) && songId) {
    rawSong = (await fetchMgSong(songId)).songs[0];
    contentId = contentId || mgText(rawSong.contentId);
    copyrightId = copyrightId || mgText(rawSong.copyrightId);
  }
  if (!songId || !contentId || !copyrightId) {
    throw new PlatformRequestError("咪咕取址缺少 songId、contentId 或 copyrightId", 400, {
      code: "400",
      info: "songId, contentId and copyrightId are required",
    });
  }

  const query = buildQuery({
    ...LISTEN_CLIENT,
    toneFlag: "PQ",
    contentId,
    copyrightId,
    songId,
  });
  const response = await httpPlugin.request({
    url: `${MIGU_LISTEN_ORIGIN}${MIGU_LISTEN_PATH}?${query}`,
    method: "GET",
    headers: { "User-Agent": MOBILE_UA, Range: "bytes=0-0", Accept: "audio/*" },
    timeoutMs: 20000,
  });
  const url = (response.finalUrl ?? "").trim();
  const contentType = (response.headers?.["content-type"] ?? "").toLowerCase();
  if (response.status >= 400 || !url || /json|html|text\//.test(contentType)) {
    const detail = mgText(rawSong?.cannotCode) || `HTTP ${response.status}`;
    throw new PlatformRequestError(
      `咪咕取址失败：${detail}`,
      response.status >= 400 ? response.status : 502,
      {
        code: "403",
        info: "无法获取播放链接，可能需要会员或无版权",
        contentType,
      },
    );
  }

  const format = /flac/.test(contentType) || /\.flac(?:\?|$)/i.test(url) ? "flac" : "mp3";
  const requested = mgText(params.level);
  return {
    status: 200,
    body: {
      code: 200,
      data: {
        url,
        quality: ANONYMOUS_QUALITY,
        format,
        isFallback: !isBaseQuality(requested),
      },
    },
  };
};
