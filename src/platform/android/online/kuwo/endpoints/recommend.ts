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
 * home 读取官网首页推荐歌单，daily 读取官方最新歌单列表；
 * 私人 FM、心动模式与一起听需要登录或客户端接口，匿名网页无官方实现
 * @param params - scene（home/daily/personalFm/heart/listen）与分页参数
 * @returns 含官方 raw playlists 数组的对象，其余可选字段按场景提供
 */
export const kwRecommend: PlatformModule = async (params) => {
  const scene = String(params.scene ?? params.type ?? "home")
    .trim()
    .toLowerCase();
  if (scene === "home" || scene === "recommend") {
    const { status, body } = await webGet("/api/www/rcm/index/playlist");
    const data = asRecord(body.data);
    return {
      status,
      body: { code: 200, playlists: asRecords(data.list) },
    };
  }
  if (scene === "daily" || scene === "new" || scene === "latest") {
    const { status, body } = await webGet("/api/www/classify/playlist/getRcmPlayList", {
      pn: 1,
      rn: 20,
      order: "new",
    });
    const data = asRecord(body.data);
    return {
      status,
      body: { code: 200, playlists: asRecords(data.data) },
    };
  }
  throw new PlatformRequestError(`酷我官方匿名接口暂不支持推荐场景：${scene}`, 501, {
    code: 501,
    scene,
  });
};
