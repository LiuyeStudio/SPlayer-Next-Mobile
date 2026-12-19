import type { SongDetailResolution } from "@shared/types/songDisplay";
import type { QMSong } from "@shared/types/platform/qqmusic";
import type { KGSong } from "@shared/types/platform/kugou";
import type { MgRawSong } from "@shared/types/platform/migu";
import {
  toKugouDisplayPatch,
  toMiguDisplayPatch,
  toQQMusicDisplayPatch,
} from "@/apis/song/platformDisplay";
import { kuwoDisplayPatch, type KuwoWebSong } from "@/apis/kuwoOfficial";
import { callPluginPlatform } from "@/platform/android/online/plugin/provider";
import type { PluginPlatform } from "@/platform/android/online/plugin/types";

interface SongDisplayBody {
  code?: unknown;
  song?: unknown;
  data?: unknown;
  track?: unknown;
  tracks?: unknown;
}

/**
 * 经实时插件补全非网易云歌曲展示字段，不直连平台官方接口
 * @param source - 非网易云音乐平台
 * @param id - 平台歌曲标识
 * @returns 展示补丁；无提供方、未声明详情能力或响应不可用时明确失败
 */
export const fetchPluginSongDisplay = async (
  source: PluginPlatform,
  id: string,
): Promise<SongDetailResolution> => {
  const request =
    source === "qqmusic"
      ? { name: "song_info", params: { mid: id } }
      : source === "kugou"
        ? { name: "song_detail", params: { hash: id } }
        : source === "kuwo"
          ? { name: "song_detail", params: { rid: id } }
          : { name: "song_detail", params: { songId: id } };
  try {
    const response = await callPluginPlatform(source, request.name, request.params);
    if (response.status >= 400 || !response.body || typeof response.body !== "object") {
      return { failed: true };
    }
    const body = response.body as SongDisplayBody;
    if (Number(body.code) !== 200) return { failed: true };
    let patch;
    if (source === "qqmusic") {
      patch = body.song ? toQQMusicDisplayPatch(body.song as QMSong) : undefined;
    } else if (source === "kugou") {
      patch = body.song ? toKugouDisplayPatch(body.song as KGSong) : undefined;
    } else if (source === "kuwo") {
      const tracks = Array.isArray(body.tracks) ? body.tracks : [];
      patch = kuwoDisplayPatch(body.data as KuwoWebSong, body.track ?? tracks[0]);
    } else {
      patch = Array.isArray(body.data) ? toMiguDisplayPatch(body.data[0] as MgRawSong) : undefined;
    }
    return patch ? { patch } : { failed: true };
  } catch {
    return { failed: true };
  }
};
