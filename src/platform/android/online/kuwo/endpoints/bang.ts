/**
 * 酷我官方榜单菜单与榜单歌曲
 */

import type { PlatformModule } from "../../http";
import { webTracksOf } from "../normalize";
import { asRecord, pageOf, requireParam } from "../params";
import { webGet } from "../web";

/**
 * 官方榜单菜单
 * @param _params - 无参数
 * @returns 官方 data 中的榜单分组
 */
export const kwBangMenu: PlatformModule = async (_params) => {
  const { status, body } = await webGet("/api/www/bang/bang/bangMenu");
  return { status, body };
};

/**
 * 榜单歌曲
 * @param params - bangId/sourceid/id 与 pn/page、rn/limit/pageSize
 * @returns 官方榜单 data 与额外统一 tracks
 */
export const kwBangSongs: PlatformModule = async (params) => {
  const bangId = requireParam("bangId", params.bangId, params.sourceid, params.id);
  const { pn, rn } = pageOf(params, 100);
  const { status, body } = await webGet("/api/www/bang/bang/musicList", { bangId, pn, rn });
  const data = asRecord(body.data);
  return { status, body: { ...body, tracks: webTracksOf(data.musicList) } };
};
