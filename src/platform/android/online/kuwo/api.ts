/**
 * 酷我接口名到实现的映射
 *
 * 只覆盖渲染层实际调用的接口，未注册的名字直接报错，
 * 与网易云的 api.ts 保持同一种失败语义
 */

import type { PlatformModule, PlatformResponse } from "../http";
import { kwAlbumInfo } from "./endpoints/album";
import { kwArtistAlbums, kwArtistInfo, kwArtistList, kwArtistSongs } from "./endpoints/artist";
import { kwBangMenu, kwBangSongs } from "./endpoints/bang";
import { kwComments, kwHotComments } from "./endpoints/comment";
import {
  kwPlaylistByTag,
  kwPlaylistHome,
  kwPlaylistInfo,
  kwPlaylistNew,
  kwPlaylistTags,
} from "./endpoints/playlist";
import { kwRecommend } from "./endpoints/recommend";
import { kwSearch } from "./endpoints/search";
import { kwSearchAlbum, kwSearchArtist, kwSearchPlaylist } from "./endpoints/searchMore";
import { kwCover, kwLyric, kwSongDetail, kwSongDetails } from "./endpoints/song";
import { kwSongUrl } from "./endpoints/songUrl";
import { kwUserLikes, kwUserProfile } from "./endpoints/unavailable";

/** 全部已实现接口 */
const modules: Record<string, PlatformModule> = {
  album_info: kwAlbumInfo,
  album: kwAlbumInfo,
  artist_albums: kwArtistAlbums,
  artist_info: kwArtistInfo,
  artist: kwArtistInfo,
  artist_list: kwArtistList,
  artist_songs: kwArtistSongs,
  bang_menu: kwBangMenu,
  bang_songs: kwBangSongs,
  comment_hot: kwHotComments,
  comment: kwComments,
  comments: kwComments,
  cover: kwCover,
  lyric: kwLyric,
  playlist_by_tag: kwPlaylistByTag,
  playlist_home: kwPlaylistHome,
  playlist_info: kwPlaylistInfo,
  playlist: kwPlaylistInfo,
  playlist_new: kwPlaylistNew,
  playlist_tags: kwPlaylistTags,
  recommend: kwRecommend,
  search: kwSearch,
  search_album: kwSearchAlbum,
  search_artist: kwSearchArtist,
  search_playlist: kwSearchPlaylist,
  songDetail: kwSongDetail,
  song_detail: kwSongDetail,
  songDetails: kwSongDetails,
  song_details: kwSongDetails,
  songUrl: kwSongUrl,
  song_url: kwSongUrl,
  user_likes: kwUserLikes,
  user_profile: kwUserProfile,
};

/**
 * 调用酷我接口
 * @param name - 接口名
 * @param params - 接口参数
 * @returns 状态码与响应体
 */
export const callKuwo = async (
  name: string,
  params: Record<string, unknown> = {},
): Promise<PlatformResponse> => {
  const module = Object.prototype.hasOwnProperty.call(modules, name) ? modules[name] : undefined;
  if (!module) throw new Error(`Android 暂不支持该接口：${name}`);
  return module(params);
};
