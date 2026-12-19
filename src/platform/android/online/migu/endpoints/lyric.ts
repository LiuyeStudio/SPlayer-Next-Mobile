/**
 * 咪咕歌词
 *
 * 歌曲详情自带官方普通歌词地址，直接读取文本并保留原始逐字、翻译链接；
 * 不从歌词地址猜测歌曲 id，避免把其他平台的 id 当作咪咕 songId
 */

import { fetchText, PlatformRequestError, type PlatformModule } from "../../http";
import { fetchMgSong, mgText } from "./song";

/**
 * 取咪咕普通歌词
 * @param params - `{ songId, contentId? }`，songId 为曲目 id
 * @returns `{ code: 200, lrc, lrcUrl, mrcUrl?, trcUrl? }`
 */
export const mgLyric: PlatformModule = async (params) => {
  const songId = mgText(params.songId ?? params.id);
  if (!songId) {
    throw new PlatformRequestError("缺少 songId", 400, { code: "400", info: "songId required" });
  }
  const { songs } = await fetchMgSong(songId);
  const contentId = mgText(params.contentId);
  const song =
    (contentId && songs.find((item) => mgText(item.contentId) === contentId)) ||
    songs.find((item) => mgText(item.lrcUrl) || mgText(item.lyricUrl)) ||
    songs[0];
  const lrcUrl = mgText(song?.lrcUrl ?? song?.lyricUrl);
  if (!lrcUrl) {
    throw new PlatformRequestError("咪咕歌曲没有普通歌词", 404, {
      code: "404",
      info: "lyric unavailable",
    });
  }
  const { status, text } = await fetchText(lrcUrl);
  if (!text.trim()) {
    throw new PlatformRequestError("咪咕歌词为空", 404, {
      code: "404",
      info: "empty lyric",
    });
  }
  const mrcUrl = mgText(song.mrcUrl ?? song.mrcurl);
  const trcUrl = mgText(song.trcUrl);
  return {
    status,
    body: {
      code: 200,
      lrc: text.trim(),
      lrcUrl,
      ...(mrcUrl ? { mrcUrl } : {}),
      ...(trcUrl ? { trcUrl } : {}),
    },
  };
};
