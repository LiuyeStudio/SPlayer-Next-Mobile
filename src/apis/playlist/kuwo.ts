import type { Playlist, Track } from "@shared/types/player";
import { kuwoCall } from "@/apis/kuwo";
import type { KuwoPlaylistInfo } from "@/apis/kuwoOfficial";
import { displayCount, displayText } from "@/apis/song/displayPatch";

interface KuwoPlaylistResponse {
  code?: number;
  msg?: string;
  message?: string;
  data?: KuwoPlaylistInfo;
  tracks?: Track[];
}

/**
 * 获取酷我歌单详情与歌曲列表
 * @param id - 歌单 pid
 * @param fallbackName - 官方名缺失时的兜底名称
 * @returns 歌单元数据与官方页曲目
 */
export const fetchKuwoPlaylist = async (
  id: string,
  fallbackName: string,
): Promise<{ playlist: Playlist; tracks: Track[] }> => {
  const body = await kuwoCall<KuwoPlaylistResponse>("playlist_info", { pid: id });
  if (Number(body.code) !== 200) {
    throw new Error(body.msg || body.message || `酷我歌单请求失败: ${body.code}`);
  }
  const raw = body.data ?? {};
  const tracks = Array.isArray(body.tracks) ? body.tracks : [];
  const first = tracks[0];
  return {
    playlist: {
      id: displayText(raw.id) ?? id,
      name: displayText(raw.name) || fallbackName,
      cover:
        displayText(raw.img) ??
        displayText(raw.img700) ??
        displayText(raw.img500) ??
        displayText(raw.img300) ??
        first?.album?.cover ??
        first?.cover,
      description: displayText(raw.info) ?? displayText(raw.desc),
      owner: displayText(raw.userName) ?? displayText(raw.uname),
      trackCount: displayCount(raw.total) ?? tracks.length,
    },
    tracks,
  };
};
