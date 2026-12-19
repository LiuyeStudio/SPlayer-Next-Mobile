import type { MgRawSong } from "@shared/types/platform/migu";
import type { Playlist, Track } from "@shared/types/player";
import { miguCall } from "@/apis/migu";
import { displayCount, displayText } from "@/apis/song/displayPatch";
import { mgSongToTrack } from "@/utils/format/migu";

interface MiguPlaylistResponse {
  code?: number;
  message?: string;
  id?: string;
  name?: string;
  description?: string;
  creator?: string;
  creatorName?: string;
  cover?: string;
  total?: number;
  songs?: MgRawSong[];
}

/**
 * 获取咪咕歌单详情与歌曲列表
 * @param id - 歌单 playlistId
 * @param fallbackName - 官方名缺失时的兜底名称
 * @returns 歌单元数据与统一曲目
 */
export const fetchMiguPlaylist = async (
  id: string,
  fallbackName: string,
): Promise<{ playlist: Playlist; tracks: Track[] }> => {
  const body = await miguCall<MiguPlaylistResponse>("playlist_detail", { playlistId: id });
  if (Number(body.code) !== 200) {
    throw new Error(body.message || `咪咕歌单请求失败: ${body.code}`);
  }
  const tracks = (Array.isArray(body.songs) ? body.songs : []).map(mgSongToTrack);
  const first = tracks[0];
  return {
    playlist: {
      id: displayText(body.id) ?? id,
      name: displayText(body.name) || fallbackName,
      cover: displayText(body.cover) ?? first?.album?.cover,
      description: displayText(body.description),
      owner: displayText(body.creator) ?? displayText(body.creatorName),
      trackCount: displayCount(body.total) ?? tracks.length,
    },
    tracks,
  };
};
