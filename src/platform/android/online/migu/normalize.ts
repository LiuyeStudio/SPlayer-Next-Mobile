import type { Track } from "@shared/types/player";
import type { MgRawSong } from "@shared/types/platform/migu";
import { mgSongToTrack } from "@/utils/format/migu";

/**
 * 将咪咕官方歌曲对象转换为应用统一曲目
 * @param raw - 官方歌曲对象
 * @returns 可直接入队与播放的 Track
 */
export const normalizeMiguTrack = (raw: Record<string, unknown>): Track =>
  mgSongToTrack(raw as unknown as MgRawSong);
