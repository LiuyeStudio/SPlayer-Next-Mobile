/**
 * 咪咕接口名到实现的映射
 *
 * 公开资源与公开推荐无需登录；旧推荐入口仍只读取原生持久罐中的当前账号凭据
 */

import { mgSearch } from "./endpoints/search";
import { mgHeartMode, mgListenFreely, mgTodayRecommend } from "./endpoints/recommend";
import { mgSongDetail } from "./endpoints/song";
import { mgSongUrl } from "./endpoints/songUrl";
import { mgLyric } from "./endpoints/lyric";
import {
  mgAlbum,
  mgAlbumSongs,
  mgArtist,
  mgArtistAlbums,
  mgArtistSongs,
  mgCover,
  mgPlaylist,
  mgPlaylistSongs,
} from "./endpoints/resources";
import { mgComment } from "./endpoints/comments";
import { mgRecommend } from "./endpoints/recommend";
import type { PlatformModule, PlatformResponse } from "../http";

/** 全部已实现接口，带旧账号语义的推荐入口仍只对当前登录账号生效 */
const modules: Record<string, PlatformModule> = {
  search: mgSearch,
  song_url: mgSongUrl,
  song_info: mgSongDetail,
  song_detail: mgSongDetail,
  lyric: mgLyric,
  lyrics: mgLyric,
  album: mgAlbum,
  album_detail: mgAlbum,
  album_songs: mgAlbumSongs,
  artist: mgArtist,
  artist_detail: mgArtist,
  singer: mgArtist,
  singer_detail: mgArtist,
  artist_songs: mgArtistSongs,
  singer_songs: mgArtistSongs,
  artist_albums: mgArtistAlbums,
  singer_albums: mgArtistAlbums,
  playlist: mgPlaylist,
  playlist_detail: mgPlaylist,
  playlist_songs: mgPlaylistSongs,
  cover: mgCover,
  comment: mgComment,
  comments: mgComment,
  recommend: mgRecommend,
  today_recommend: mgTodayRecommend,
  heart_mode: mgHeartMode,
  listen_freely: mgListenFreely,
};

/**
 * 调用咪咕接口
 * @param name - 接口名
 * @param params - 接口参数
 * @returns 状态码与响应体
 */
export const callMigu = async (
  name: string,
  params: Record<string, unknown> = {},
): Promise<PlatformResponse> => {
  const module = Object.prototype.hasOwnProperty.call(modules, name) ? modules[name] : undefined;
  if (!module) throw new Error(`Android 暂不支持该接口：${name}`);
  return module(params);
};
