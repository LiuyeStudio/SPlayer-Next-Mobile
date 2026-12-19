/**
 * 酷我歌单详情、标签、分类与推荐歌单
 */

import type { PlatformModule } from "../../http";
import { webTracksOf } from "../normalize";
import { asRecord, pageOf, pickText, requireParam } from "../params";
import { webGet } from "../web";

/**
 * 歌单详情
 * @param params - pid/playlistId/id 与分页参数
 * @returns 官方歌单 data 与额外统一 tracks，musicList 按 pn/rn 分页
 */
export const kwPlaylistInfo: PlatformModule = async (params) => {
  const pid = requireParam("pid", params.pid, params.playlistId, params.id);
  const { pn, rn } = pageOf(params, 30);
  const { status, body } = await webGet("/api/www/playlist/playListInfo", { pid, pn, rn });
  const data = asRecord(body.data);
  return { status, body: { ...body, tracks: webTracksOf(data.musicList) } };
};

/**
 * 歌单标签分组
 * @param _params - 无参数
 * @returns 官方分组数组，每组含 data 标签项
 */
export const kwPlaylistTags: PlatformModule = async (_params) => {
  const { status, body } = await webGet("/api/www/playlist/getTagList");
  return { status, body };
};

/**
 * 按标签读取歌单
 * @param params - id/tagId、pn/page、rn/limit/pageSize
 * @returns 官方 data（total/data）
 */
export const kwPlaylistByTag: PlatformModule = async (params) => {
  const id = requireParam("id", params.id, params.tagId, params.tagid);
  const { pn, rn } = pageOf(params, 30);
  const { status, body } = await webGet("/api/www/classify/playlist/getTagPlayList", {
    id,
    pn,
    rn,
  });
  return { status, body };
};

/**
 * 最新歌单推荐
 * @param params - order（new/hot，缺省 new）与分页参数
 * @returns 官方 data（total/data）
 */
export const kwPlaylistNew: PlatformModule = async (params) => {
  const { pn, rn } = pageOf(params, 20);
  const order = pickText(params.order, "new");
  const { status, body } = await webGet("/api/www/classify/playlist/getRcmPlayList", {
    pn,
    rn,
    order,
  });
  return { status, body };
};

/**
 * 官网首页推荐歌单卡片
 * @param _params - 无参数
 * @returns 官方 data（list）
 */
export const kwPlaylistHome: PlatformModule = async (_params) => {
  const { status, body } = await webGet("/api/www/rcm/index/playlist");
  return { status, body };
};
