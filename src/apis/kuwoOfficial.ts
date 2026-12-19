import type { Track } from "@shared/types/player";
import type { SongDisplayPatch } from "@shared/types/songDisplay";
import type { CoverItem } from "@/types/artist";
import { displayCount, displayText, displayYear, trackToDisplayPatch } from "./song/displayPatch";

/** 酷我官方网页歌曲的展示相关字段 */
export interface KuwoWebSong {
  rid?: number | string;
  musicrid?: string;
  name?: string;
  artist?: string;
  artistid?: number | string;
  album?: string;
  albumid?: number | string;
  duration?: number | string;
  releaseDate?: string;
  pic?: string;
  albumpic?: string;
  pic120?: string;
  score100?: number | string;
  lang?: string;
  albuminfo?: string;
}

/** 酷我官方专辑数据的展示相关字段 */
export interface KuwoAlbumInfo {
  album?: string;
  albumid?: number | string;
  artist?: string;
  artistid?: number | string;
  pic?: string;
  releaseDate?: string;
  total?: number | string;
  albuminfo?: string;
  lang?: string;
}

/** 酷我官方歌手数据的展示相关字段 */
export interface KuwoArtistInfo {
  id?: number | string;
  name?: string;
  pic?: string;
  pic120?: string;
  pic300?: string;
  musicNum?: number | string;
  albumNum?: number | string;
}

/** 酷我官方歌单数据的展示相关字段 */
export interface KuwoPlaylistInfo {
  id?: number | string;
  name?: string;
  img?: string;
  img700?: string;
  img500?: string;
  img300?: string;
  uname?: string;
  userName?: string;
  total?: number | string;
  tag?: string;
  info?: string;
  desc?: string;
  listencnt?: number | string;
}

/**
 * 从酷我官方歌曲数据构造展示补丁
 * @param raw - songInfo 返回的官方 data
 * @param track - 原生归一化后的曲目
 * @returns 专辑、封面、年份、语言与口碑分补丁
 */
export const kuwoDisplayPatch = (
  raw: KuwoWebSong | undefined,
  track?: Track,
): SongDisplayPatch | undefined => {
  const patch = trackToDisplayPatch(track) ?? {};
  const cover = displayText(raw?.pic) ?? displayText(raw?.albumpic) ?? displayText(raw?.pic120);
  const year = displayYear(raw?.releaseDate);
  const albumId = displayText(raw?.albumid);
  const albumName = displayText(raw?.album);
  const albumArtist = displayText(raw?.artist);
  if (cover || albumId || albumName) {
    const existing = patch.album ?? track?.album;
    patch.album = {
      ...existing,
      id: albumId ?? existing?.id,
      name: albumName || existing?.name || "",
      cover: cover ?? existing?.cover,
      coverOriginal: existing?.coverOriginal,
      artist: albumArtist ?? existing?.artist,
      year: year ?? existing?.year,
    };
  }
  if (cover) patch.cover = cover;
  if (year) patch.year = year;
  if (raw?.score100 !== undefined) {
    const score = Number(raw.score100);
    if (Number.isFinite(score) && score >= 0 && score <= 100) {
      patch.rating = { score: Math.round(score * 10) / 10, max: 100, source: "kuwo" };
    }
  }
  const language = displayText(raw?.lang);
  if (language) {
    patch.facets = [{ key: "language", label: "语言", values: [language] }];
  }
  return Object.keys(patch).length ? patch : undefined;
};

/**
 * 将酷我官方专辑转换为列表展示项
 * @param album - artistAlbum 返回的官方专辑
 * @returns 可导航到专辑详情的列表项
 */
export const kuwoAlbumToCoverItem = (album: KuwoAlbumInfo): CoverItem => ({
  id: displayText(album.albumid) ?? "",
  title: displayText(album.album) ?? "",
  cover: displayText(album.pic),
  subtitle: displayText(album.artist) ?? "",
  trackCount: displayCount(album.total) ?? 0,
});
