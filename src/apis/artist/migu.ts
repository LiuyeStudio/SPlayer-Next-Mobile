import type { MgRawSong } from "@shared/types/platform/migu";
import type { ArtistProfile, CoverItem } from "@/types/artist";
import { miguCall } from "@/apis/migu";
import { displayCount, displayText } from "@/apis/song/displayPatch";
import { mgSongToTrack } from "@/utils/format/migu";

interface MiguArtistInfo {
  id?: string;
  name?: string;
  cover?: string;
  avatar?: string;
  songCount?: number;
  albumCount?: number;
}

interface MiguArtistAlbum {
  id?: string;
  name?: string;
  cover?: string;
  artist?: string;
  publishTime?: string;
}

interface MiguArtistResponse {
  code?: number;
  message?: string;
  artist?: MiguArtistInfo;
  songs?: MgRawSong[];
  albums?: MiguArtistAlbum[];
}

/**
 * 获取咪咕歌手资料、首批歌曲与专辑
 * @param id - 歌手 singerId
 * @param fallbackName - 官方名缺失时的兜底名称
 * @returns 可展示的在线歌手资料
 */
export const fetchMiguArtist = async (id: string, fallbackName: string): Promise<ArtistProfile> => {
  const body = await miguCall<MiguArtistResponse>("artist_detail", { artistId: id });
  if (Number(body.code) !== 200) {
    throw new Error(body.message || `咪咕歌手请求失败: ${body.code}`);
  }
  const artist = body.artist ?? {};
  const tracks = (Array.isArray(body.songs) ? body.songs : []).map(mgSongToTrack);
  const albums: CoverItem[] = (Array.isArray(body.albums) ? body.albums : [])
    .map((album) => ({
      id: displayText(album.id) ?? "",
      title: displayText(album.name) ?? "",
      cover: displayText(album.cover),
      subtitle: displayText(album.artist) ?? "",
      trackCount: 0,
    }))
    .filter((album) => album.id);
  const count = displayCount(artist.songCount);
  const albumCount = displayCount(artist.albumCount);
  return {
    id: displayText(artist.id) ?? id,
    name: displayText(artist.name) || fallbackName,
    avatar: displayText(artist.avatar) ?? displayText(artist.cover),
    source: "migu",
    tracks,
    albums,
    trackCount: count ?? tracks.length,
    albumCount: albumCount ?? albums.length,
  };
};
