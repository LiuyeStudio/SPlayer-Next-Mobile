import type { Track } from "@shared/types/player";
import type { MgRawSong } from "@shared/types/platform/migu";
import type { SongDetailResolution, SongDisplayPatch } from "@shared/types/songDisplay";
import { ErrorCode } from "@shared/types/errors";
import { miguCall } from "@/apis/migu";
import { mgAssetUrl, mgSongToTrack } from "@/utils/format/migu";
import { trackToDisplayPatch } from "./displayPatch";

export type MiguPlayUrlResult =
  | { available: true; url: string; isTrial: boolean; quality?: string; isFallback?: boolean }
  | { available: false; errorCode: ErrorCode };

interface MiguSongUrlResponse {
  code: number;
  message?: string;
  data?: { url?: string; quality?: string; format?: string; isFallback?: boolean };
}

interface MiguSongDetailResponse {
  code?: number | string;
  message?: string;
  info?: string;
  data?: MgRawSong[];
}

/**
 * 从咪咕官方曲目构造歌词外展示补丁
 * @param song - 官方 song_detail 原始曲目
 * @returns 专辑封面与歌手头像补丁，缺失字段不占用原值
 */
export const toMiguDisplayPatch = (song: MgRawSong): SongDisplayPatch | undefined => {
  const track = mgSongToTrack(song);
  const patch = trackToDisplayPatch(track) ?? {};
  const cover = [song.img3, song.img2, song.img1]
    .map((value) => mgAssetUrl(value))
    .find((value): value is string => !!value);
  if (cover) {
    patch.cover = cover;
    if (track.album?.id || track.album?.name) {
      patch.album = { ...patch.album, ...track.album, cover };
    }
  }
  const artists = (song.singerList ?? [])
    .map((singer) => ({ avatar: mgAssetUrl(singer.img) }))
    .filter((artist): artist is { avatar: string } => !!artist.avatar);
  if (artists.length) patch.artists = artists;
  return Object.keys(patch).length ? patch : undefined;
};

/**
 * 获取咪咕单曲官方详情并转换为展示补丁
 * @param id - 歌曲 songId
 * @returns 官方详情补丁，缺失或请求失败时仅标记失败
 */
export const fetchMiguSongDetail = async (id: string): Promise<SongDetailResolution> => {
  try {
    const body = await miguCall<MiguSongDetailResponse>("song_detail", { songId: id });
    const song = Number(body.code) === 200 && Array.isArray(body.data) ? body.data[0] : undefined;
    const patch = song ? toMiguDisplayPatch(song) : undefined;
    return patch ? { patch } : { failed: true };
  } catch {
    return { failed: true };
  }
};

/**
 * 解析咪咕官方播放地址
 * 暂无内容 ID 时由原生端按 songId 补查详情，匿名会话的 128k 降级保留真实标记
 * @param track - 咪咕曲目，id 为 songId，extId 为 copyrightId
 * @param level - 渲染层音质偏好
 * @returns 官方直链及实际音质，无法取得时返回明确错误码
 */
export const resolveMiguUrl = async (track: Track, level?: string): Promise<MiguPlayUrlResult> => {
  try {
    const result = await miguCall<MiguSongUrlResponse>("song_url", {
      songId: track.id,
      contentId: track.mediaId || undefined,
      copyrightId: track.extId || undefined,
      level,
    });
    if (result.code === 200 && result.data?.url) {
      return {
        available: true,
        url: result.data.url,
        isTrial: false,
        quality: result.data.quality,
        isFallback: result.data.isFallback,
      };
    }
  } catch (error) {
    console.warn("[migu] resolve URL failed:", error);
  }
  return { available: false, errorCode: ErrorCode.URL_RESOLVE_FAILED };
};
