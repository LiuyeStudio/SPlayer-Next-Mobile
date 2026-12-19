/**
 * 酷我推荐场景，只映射已实测的官方匿名接口
 */

import { PlatformRequestError } from "../../http";
import type { PlatformModule } from "../../http";
import { asRecord, asRecords } from "../params";
import { webGet } from "../web";

/**
 * 统一推荐入口
 *
 * 只映射官网首页真实返回的推荐歌单。未找到每日歌曲、私人 FM、心动模式与一起听的
 * 匿名官方曲目接口，不用最新歌单冒充每日推荐
 * @param params - scene（仅 home）
 * @returns 含官方 raw playlists 数组的对象
 */
export const kwRecommend: PlatformModule = async (params) => {
  const scene = String(params.scene ?? params.type ?? "home")
    .trim()
    .toLowerCase();
  if (scene === "home") {
    const { status, body } = await webGet("/api/www/rcm/index/playlist");
    const data = asRecord(body.data);
    return {
      status,
      body: { code: 200, playlists: asRecords(data.list) },
    };
  }
  throw new PlatformRequestError(`酷我官方匿名接口暂不支持推荐场景：${scene}`, 501, {
    code: 501,
    scene,
  });
};
