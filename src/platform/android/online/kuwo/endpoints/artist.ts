/**
 * 酷我歌手详情、歌曲、专辑与歌手列表
 */

import type { PlatformModule } from "../../http";
import { webTracksOf } from "../normalize";
import { asRecord, pageOf, pickText, requireParam } from "../params";
import { webGet } from "../web";

/**
 * 读取歌手 ID，兼容 artistId/artistid/id
 * @param params - 端点参数
 * @returns 歌手 ID
 */
const artistIdOf = (params: Record<string, unknown>): string =>
  requireParam("artistId", params.artistId, params.artistid, params.id);

/**
 * 歌手详情，也支持按官方 artistName 查询
 * @param params - artistId/artistid/id 或 artistName/name
 * @returns 官方歌手 data，额外 track 不含歌曲
 */
export const kwArtistInfo: PlatformModule = async (params) => {
  const artistId = pickText(params.artistId, params.artistid, params.id);
  const artistName = pickText(params.artistName, params.name);
  if (!artistId && !artistName) requireParam("artistId", params.artistId);
  const query: Record<string, unknown> = artistId ? { artistid: artistId } : { artistName };
  const { status, body } = await webGet("/api/www/artist/artist", query);
  return { status, body };
};

/**
 * 歌手歌曲列表
 * @param params - artistId/artistid/id 与分页参数
 * @returns 官方 data（total/list）与额外统一 tracks
 */
export const kwArtistSongs: PlatformModule = async (params) => {
  const artistid = artistIdOf(params);
  const { pn, rn } = pageOf(params, 30);
  const { status, body } = await webGet("/api/www/artist/artistMusic", {
    artistid,
    pn,
    rn,
  });
  const data = asRecord(body.data);
  return { status, body: { ...body, tracks: webTracksOf(data.list) } };
};

/**
 * 歌手专辑列表
 * @param params - artistId/artistid/id 与分页参数
 * @returns 官方 data（total/albumList）
 */
export const kwArtistAlbums: PlatformModule = async (params) => {
  const artistid = artistIdOf(params);
  const { pn, rn } = pageOf(params, 30);
  const { status, body } = await webGet("/api/www/artist/artistAlbum", {
    artistid,
    pn,
    rn,
  });
  return { status, body };
};

/**
 * 歌手列表，官方 artistInfo 是分类歌手列表而不是单歌手详情
 * @param params - category、prefix、pn/page、rn/limit/pageSize
 * @returns 官方 data（total/artistList）
 */
export const kwArtistList: PlatformModule = async (params) => {
  const { pn, rn } = pageOf(params, 30);
  const category = pickText(params.category, params.type, "0");
  const prefix = pickText(params.prefix, params.initial, params.area);
  const { status, body } = await webGet("/api/www/artist/artistInfo", {
    category,
    prefix,
    pn,
    rn,
  });
  return { status, body };
};
