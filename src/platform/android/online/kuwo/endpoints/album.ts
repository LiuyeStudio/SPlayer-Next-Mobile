/**
 * 酷我专辑详情
 */

import type { PlatformModule } from "../../http";
import { webTracksOf } from "../normalize";
import { asRecord, pageOf, requireParam } from "../params";
import { webGet } from "../web";

/**
 * 专辑详情与曲目
 * @param params - albumId/albumid/id、pn/page、rn/limit/pageSize
 * @returns 官方专辑 data 与额外统一 tracks，官方 musicList 按 pn/rn 分页
 */
export const kwAlbumInfo: PlatformModule = async (params) => {
  const albumId = requireParam("albumId", params.albumId, params.albumid, params.id);
  const { pn, rn } = pageOf(params, 100);
  const { status, body } = await webGet("/api/www/album/albumInfo", { albumId, pn, rn });
  const data = asRecord(body.data);
  return { status, body: { ...body, tracks: webTracksOf(data.musicList) } };
};
