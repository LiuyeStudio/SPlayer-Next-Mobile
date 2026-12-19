import type { Track } from "@shared/types/player";
import type { KGSong } from "@shared/types/platform/kugou";
import type { SongDetailResolution, SongDisplayPatch } from "@shared/types/songDisplay";
import { ErrorCode } from "@shared/types/errors";
import { getQualityLevel, type QualityLevel } from "@/utils/quality";
import { kugouCall } from "@/apis/kugou";
import { kgSongToTrack } from "@/utils/format/kugou";
import { trackToDisplayPatch } from "./displayPatch";

export type KugouPlayUrlResult =
  | {
      available: true;
      url: string;
      isTrial: boolean;
      quality?: string;
      isFallback?: boolean;
    }
  | { available: false; errorCode: ErrorCode };

interface SongUrlResponse {
  code: number;
  message?: string;
  data?: { url?: string; quality?: string; isTrial?: boolean; isFallback?: boolean };
}

interface KGSongDetailResponse {
  code?: number;
  message?: string;
  song?: KGSong;
}

/**
 * 从酷狗官方曲目构造歌词外展示补丁
 * @param song - 原生 song_detail 返回的归一化曲目
 * @returns 专辑与封面补丁，没有可用字段时为 undefined
 */
export const toKugouDisplayPatch = (song: KGSong): SongDisplayPatch | undefined =>
  trackToDisplayPatch(kgSongToTrack(song));

/**
 * 获取酷狗单曲官方详情并转换为展示补丁
 * @param id - 歌曲 hash
 * @returns 官方详情补丁，缺失或请求失败时仅标记失败
 */
export const fetchKugouSongDetail = async (id: string): Promise<SongDetailResolution> => {
  try {
    const body = await kugouCall<KGSongDetailResponse>("song_detail", { hash: id });
    const patch = body.code === 200 && body.song ? toKugouDisplayPatch(body.song) : undefined;
    return patch ? { patch } : { failed: true };
  } catch {
    return { failed: true };
  }
};

const QUALITY_ORDER: QualityLevel[] = ["lq", "sq", "hq", "lossless", "hi-res"];

const clampQuality = (requested: QualityLevel, track: Track): QualityLevel => {
  const available = getQualityLevel(track.quality);
  return QUALITY_ORDER[
    Math.min(QUALITY_ORDER.indexOf(requested), QUALITY_ORDER.indexOf(available))
  ];
};

export const resolveKugouUrl = async (
  track: Track,
  level: QualityLevel,
): Promise<KugouPlayUrlResult> => {
  try {
    const result = await kugouCall<SongUrlResponse>("song_url", {
      hash: track.id,
      audioId: track.extId,
      albumId: track.album?.id,
      level: clampQuality(level, track),
    });
    if (result.code === 200 && result.data?.url) {
      return {
        available: true,
        url: result.data.url,
        isTrial: result.data.isTrial === true,
        quality: result.data.quality,
        isFallback: result.data.isFallback,
      };
    }
    console.warn("[kugou] resolve URL failed:", result.message || `code ${result.code}`);
  } catch (error) {
    console.warn("[kugou] resolve URL failed:", error);
  }
  return { available: false, errorCode: ErrorCode.URL_RESOLVE_FAILED };
};
