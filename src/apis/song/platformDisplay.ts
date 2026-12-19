import type { KGSong } from "@shared/types/platform/kugou";
import type { MgRawSong } from "@shared/types/platform/migu";
import type { QMSong } from "@shared/types/platform/qqmusic";
import type { SongDisplayPatch } from "@shared/types/songDisplay";
import { kgSongToTrack } from "@/utils/format/kugou";
import { mgAssetUrl, mgSongToTrack } from "@/utils/format/migu";
import { qqArtistCover, qqSongToTrack } from "@/utils/format/qqmusic";
import { trackToDisplayPatch } from "./displayPatch";

/**
 * 从 QQ 官方曲目构造歌词外展示补丁
 * @param song - 原生 song_info 返回的归一化曲目
 * @returns 专辑、封面与可推导的歌手头像补丁
 */
export const toQQMusicDisplayPatch = (song: QMSong): SongDisplayPatch | undefined => {
  const track = qqSongToTrack(song);
  const patch = trackToDisplayPatch(track) ?? {};
  const artists = (song.artists ?? [])
    .map((artist) => artist.mid?.trim())
    .filter((mid): mid is string => !!mid)
    .map((mid) => ({ avatar: qqArtistCover(mid) }));
  if (artists.length) patch.artists = artists;
  return Object.keys(patch).length ? patch : undefined;
};

/**
 * 从酷狗官方曲目构造歌词外展示补丁
 * @param song - 原生 song_detail 返回的归一化曲目
 * @returns 专辑与封面补丁，没有可用字段时为 undefined
 */
export const toKugouDisplayPatch = (song: KGSong): SongDisplayPatch | undefined =>
  trackToDisplayPatch(kgSongToTrack(song));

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
