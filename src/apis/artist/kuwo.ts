import type { Track } from "@shared/types/player";
import type { ArtistProfile } from "@/types/artist";
import { kuwoCall } from "@/apis/kuwo";
import { kuwoAlbumToCoverItem, type KuwoAlbumInfo, type KuwoArtistInfo } from "@/apis/kuwoOfficial";
import { displayCount, displayText } from "@/apis/song/displayPatch";

interface KuwoArtistResponse {
  code?: number;
  msg?: string;
  message?: string;
  data?: KuwoArtistInfo;
}

interface KuwoArtistSongsResponse {
  code?: number;
  msg?: string;
  message?: string;
  data?: { total?: number | string; list?: unknown[] };
  tracks?: Track[];
}

interface KuwoArtistAlbumsResponse {
  code?: number;
  msg?: string;
  message?: string;
  data?: { total?: number | string; albumList?: KuwoAlbumInfo[] };
}

/**
 * 读取酷我响应中的业务错误信息
 * @param body - 官方接口响应
 * @param fallback - 默认错误描述
 * @returns 可读的业务错误
 */
const responseError = (body: { code?: number; msg?: string; message?: string }, fallback: string) =>
  new Error(body.msg || body.message || `${fallback}: ${body.code}`);

/**
 * 获取酷我歌手资料、歌曲与专辑
 * @param id - 歌手 artistid
 * @param fallbackName - 官方名缺失时的兜底名称
 * @returns 可展示的在线歌手资料
 */
export const fetchKuwoArtist = async (id: string, fallbackName: string): Promise<ArtistProfile> => {
  const [infoBody, songsBody, albumsBody] = await Promise.all([
    kuwoCall<KuwoArtistResponse>("artist_info", { artistId: id }),
    kuwoCall<KuwoArtistSongsResponse>("artist_songs", { artistId: id }),
    kuwoCall<KuwoArtistAlbumsResponse>("artist_albums", { artistId: id }),
  ]);
  if (Number(infoBody.code) !== 200) throw responseError(infoBody, "酷我歌手请求失败");
  if (Number(songsBody.code) !== 200) throw responseError(songsBody, "酷我歌手歌曲请求失败");
  if (Number(albumsBody.code) !== 200) throw responseError(albumsBody, "酷我歌手专辑请求失败");
  const raw = infoBody.data ?? {};
  const tracks = Array.isArray(songsBody.tracks) ? songsBody.tracks : [];
  const albums = (Array.isArray(albumsBody.data?.albumList) ? albumsBody.data.albumList : [])
    .map(kuwoAlbumToCoverItem)
    .filter((album) => album.id);
  return {
    id: displayText(raw.id) ?? id,
    name: displayText(raw.name) || fallbackName,
    avatar: displayText(raw.pic300) ?? displayText(raw.pic120) ?? displayText(raw.pic),
    source: "kuwo",
    tracks,
    albums,
    trackCount: displayCount(raw.musicNum) ?? tracks.length,
    albumCount: displayCount(raw.albumNum) ?? displayCount(albumsBody.data?.total) ?? albums.length,
  };
};
