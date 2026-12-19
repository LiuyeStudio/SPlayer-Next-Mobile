import type { Track } from "@shared/types/player";
import type { QMSong } from "@shared/types/platform/qqmusic";
import type { SongDetailResolution, SongDisplayPatch } from "@shared/types/songDisplay";
import { ErrorCode } from "@shared/types/errors";
import type { QualityLevel } from "@/utils/quality";
import { qqmusicCall } from "@/apis/qqmusic";
import { qqArtistCover, qqSongToTrack } from "@/utils/format/qqmusic";
import { trackToDisplayPatch } from "./displayPatch";

export type QQMusicPlayUrlResult =
  | {
      available: true;
      url: string;
      isTrial: boolean;
      quality?: string;
      isFallback?: boolean;
    }
  | { available: false; errorCode: ErrorCode };

interface SongUrlData {
  id: string;
  url: string;
  level?: string;
  format?: string;
  isFallback?: boolean;
}

interface SongUrlResponse {
  code: number;
  message?: string;
  data?: SongUrlData[];
}

interface QQSongDetailResponse {
  code?: number;
  message?: string;
  song?: QMSong;
}

/**
 * 从 QQ 官方曲目构造歌词外展示补丁
 * @param song - 原生 song_info 返回的归一化曲目
 * @returns 专辑、封面与可推导的歌手头像补丁
 */
export const toQQMusicDisplayPatch = (song: QMSong): SongDisplayPatch | undefined => {
  const track = qqSongToTrack(song);
  const patch = trackToDisplayPatch(track) ?? {};
  const artists = (song.artists ?? [])
    .map((artist) => artist.mid?.trim())
    .filter((mid): mid is string => !!mid)
    .map((mid) => ({ avatar: qqArtistCover(mid) }));
  if (artists.length) patch.artists = artists;
  return Object.keys(patch).length ? patch : undefined;
};

/**
 * 获取 QQ 单曲官方详情并转换为展示补丁
 * @param id - 歌曲 MID
 * @returns 官方详情补丁，缺失或请求失败时仅标记失败
 */
export const fetchQQMusicSongDetail = async (id: string): Promise<SongDetailResolution> => {
  try {
    const body = await qqmusicCall<QQSongDetailResponse>("song_info", { mid: id });
    const patch = body.code === 200 && body.song ? toQQMusicDisplayPatch(body.song) : undefined;
    return patch ? { patch } : { failed: true };
  } catch {
    return { failed: true };
  }
};

/**
 * 解析 QM 单曲的播放 URL
 * @param track - 待解析的 Track（track.id 为 songmid）
 * @param songLevel - 音质偏好
 */
export const resolveQQMusicUrl = async (
  track: Track,
  songLevel: QualityLevel,
): Promise<QQMusicPlayUrlResult> => {
  try {
    const body = await qqmusicCall<SongUrlResponse>("song_url", {
      mid: track.id,
      mediaMid: track.mediaId,
      level: songLevel,
    });

    const item = body?.data?.[0];
    if (item?.url) {
      return {
        available: true,
        url: item.url,
        isTrial: false,
        quality: item.level,
        isFallback: item.isFallback,
      };
    }

    return {
      available: false,
      errorCode: ErrorCode.URL_RESOLVE_FAILED,
    };
  } catch (err) {
    console.warn("[qqmusic] resolve URL failed:", err);
    return {
      available: false,
      errorCode: ErrorCode.URL_RESOLVE_FAILED,
    };
  }
};
