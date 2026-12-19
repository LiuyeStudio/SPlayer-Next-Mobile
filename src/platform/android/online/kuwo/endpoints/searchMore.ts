/**
 * 酷我官方网页的专辑、歌单与歌手搜索
 */

import type { PlatformModule } from "../../http";
import { pageOf, requireParam } from "../params";
import { webGet } from "../web";

/**
 * 搜索专辑
 * @param params - key/keyword/keywords 与 pn/page/offset、rn/limit/pageSize
 * @returns 官方 data（total/albumList）
 */
export const kwSearchAlbum: PlatformModule = async (params) => {
  const key = requireParam("key", params.key, params.keyword, params.keywords);
  const { pn, rn } = pageOf(params, 20);
  const { status, body } = await webGet("/api/www/search/searchAlbumBykeyWord", {
    key,
    pn,
    rn,
  });
  return { status, body };
};

/**
 * 搜索歌单
 * @param params - key/keyword/keywords 与 pn/page/offset、rn/limit/pageSize
 * @returns 官方 data（total/list）
 */
export const kwSearchPlaylist: PlatformModule = async (params) => {
  const key = requireParam("key", params.key, params.keyword, params.keywords);
  const { pn, rn } = pageOf(params, 20);
  const { status, body } = await webGet("/api/www/search/searchPlayListBykeyWord", {
    key,
    pn,
    rn,
  });
  return { status, body };
};

/**
 * 搜索歌手
 * @param params - key/keyword/keywords 与 pn/page/offset、rn/limit/pageSize
 * @returns 官方 data（total,list,artistList,pn,rn）
 */
export const kwSearchArtist: PlatformModule = async (params) => {
  const key = requireParam("key", params.key, params.keyword, params.keywords);
  const { pn, rn } = pageOf(params, 20);
  const { status, body } = await webGet("/api/www/search/searchArtistBykeyWord", {
    key,
    pn,
    rn,
  });
  return { status, body };
};
