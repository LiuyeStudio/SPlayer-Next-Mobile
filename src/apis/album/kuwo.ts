import type { Album, Track } from "@shared/types/player";
import { kuwoCall } from "@/apis/kuwo";
import type { KuwoAlbumInfo } from "@/apis/kuwoOfficial";
import { displayCount, displayText, displayYear } from "@/apis/song/displayPatch";

interface KuwoAlbumResponse {
  code?: number;
  msg?: string;
  message?: string;
  data?: KuwoAlbumInfo;
  tracks?: Track[];
}

/**
 * 获取酷我专辑详情与歌曲列表
 * @param id - 专辑 albumid
 * @param fallbackName - 官方名缺失时的兜底名称
 * @returns 专辑元数据与官方页曲目
 */
export const fetchKuwoAlbum = async (
  id: string,
  fallbackName: string,
): Promise<{ album: Album; tracks: Track[]; description?: string }> => {
  const body = await kuwoCall<KuwoAlbumResponse>("album_info", { albumId: id });
  if (Number(body.code) !== 200) {
    throw new Error(body.msg || body.message || `酷我专辑请求失败: ${body.code}`);
  }
  const raw = body.data ?? {};
  const tracks = Array.isArray(body.tracks) ? body.tracks : [];
  const first = tracks[0];
  const fallbackArtist = first?.artists
    ?.map((artist) => artist.name)
    .filter(Boolean)
    .join(" / ");
  return {
    album: {
      id: displayText(raw.albumid) ?? id,
      name: displayText(raw.album) || fallbackName,
      cover: displayText(raw.pic) ?? first?.album?.cover ?? first?.cover,
      artist: displayText(raw.artist) ?? fallbackArtist,
      trackCount: displayCount(raw.total) ?? tracks.length,
      year: displayYear(raw.releaseDate) ?? first?.year,
    },
    description: displayText(raw.albuminfo),
    tracks,
  };
};
