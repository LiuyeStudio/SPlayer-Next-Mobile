import type { Track } from "@shared/types/player";
import type { SongDetailResolution } from "@shared/types/songDisplay";
import { ErrorCode } from "@shared/types/errors";
import { kuwoCall } from "@/apis/kuwo";
import { kuwoDisplayPatch, type KuwoWebSong } from "@/apis/kuwoOfficial";

export type KuwoPlayUrlResult =
  { available: true; url: string; isTrial: boolean } | { available: false; errorCode: ErrorCode };

interface SongUrlResponse {
  code: number;
  data?: { url?: string };
}

interface KuwoSongDetailResponse {
  code?: number;
  msg?: string;
  message?: string;
  data?: KuwoWebSong;
  track?: Track;
  tracks?: Track[];
}

/**
 * 获取酷我单曲官方详情并转换为展示补丁
 * @param id - 歌曲 rid
 * @returns 官方详情补丁，缺失或请求失败时仅标记失败
 */
export const fetchKuwoSongDetail = async (id: string): Promise<SongDetailResolution> => {
  try {
    const body = await kuwoCall<KuwoSongDetailResponse>("song_detail", { rid: id });
    if (body.code !== 200) return { failed: true };
    const patch = kuwoDisplayPatch(body.data, body.track ?? body.tracks?.[0]);
    return patch ? { patch } : { failed: true };
  } catch {
    return { failed: true };
  }
};

/**
 * 取酷我播放地址
 *
 * 官方 anti.s 接口对免费曲目回直链，收费或下架曲目回说明文字，
 * 所以只认 data.url；拿不到就交给插件音源回落
 * @param track - 曲目，id 为纯数字 rid 或带 MUSIC_ 前缀
 * @returns 可用地址或失败码
 */
export const resolveKuwoUrl = async (track: Track): Promise<KuwoPlayUrlResult> => {
  try {
    const result = await kuwoCall<SongUrlResponse>("song_url", { rid: track.id });
    if (result.code === 200 && result.data?.url) {
      return { available: true, url: result.data.url, isTrial: false };
    }
  } catch (error) {
    console.warn("[kuwo] resolve URL failed:", error);
  }
  return { available: false, errorCode: ErrorCode.URL_RESOLVE_FAILED };
};
