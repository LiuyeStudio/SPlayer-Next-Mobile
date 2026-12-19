import type { MgRawSong } from "@shared/types/platform/migu";
import type { Album, Track } from "@shared/types/player";
import { miguCall } from "@/apis/migu";
import { displayCount, displayText, displayYear } from "@/apis/song/displayPatch";
import { mgSongToTrack } from "@/utils/format/migu";

interface MiguAlbumResponse {
  code?: number;
  message?: string;
  id?: string;
  name?: string;
  cover?: string;
  coverOriginal?: string;
  artist?: string;
  publishTime?: string;
  description?: string;
  total?: number;
  songs?: MgRawSong[];
}

/**
 * 获取咪咕专辑详情与歌曲列表
 * @param id - 专辑 albumId
 * @param fallbackName - 官方名缺失时的兜底名称
 * @returns 专辑元数据、统一曲目与简介
 */
export const fetchMiguAlbum = async (
  id: string,
  fallbackName: string,
): Promise<{ album: Album; tracks: Track[]; description?: string }> => {
  const body = await miguCall<MiguAlbumResponse>("album_detail", { albumId: id });
  if (Number(body.code) !== 200) {
    throw new Error(body.message || `咪咕专辑请求失败: ${body.code}`);
  }
  const tracks = (Array.isArray(body.songs) ? body.songs : []).map(mgSongToTrack);
  const first = tracks[0];
  return {
    album: {
      id: displayText(body.id) ?? id,
      name: displayText(body.name) || fallbackName,
      cover: displayText(body.cover) ?? first?.album?.cover,
      coverOriginal: displayText(body.coverOriginal) ?? first?.coverOriginal,
      artist: displayText(body.artist) ?? first?.artists?.map((artist) => artist.name).join(" / "),
      trackCount: displayCount(body.total) ?? tracks.length,
      year: displayYear(body.publishTime) ?? first?.year,
    },
    description: displayText(body.description),
    tracks,
  };
};
