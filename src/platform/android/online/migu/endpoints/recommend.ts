/**
 * 咪咕个性化推荐接口
 *
 * 三个入口都只接受原生持久罐中的当前账号凭据，不接受渲染层传入的
 * pacmtoken；接口原始 data 随响应返回，由渲染层按页面场景映射
 */

import { buildQuery, PlatformRequestError, type PlatformModule } from "../../http";
import { requestMiguPersonalized } from "../session";

/** 今日推荐接口路径，参数与咪咕 H5 页面一致 */
const TODAY_RECOMMEND_PATH =
  "/pc/v1.0/template/todayRecommendList/release?actionId=1&index=1&templateVersion=5";

/** 心动模式接口路径，种子歌曲由调用方传入 */
const HEART_MODE_PATH = "/MIGUM3.0/resource-dataloader/recommend-song-listen/v1.0";

/** 畅听模式接口路径 */
const LISTEN_FREELY_PATH = "/resource-dataloader/recommend/listen-freely/v2.0";

/** 畅听模式未指定场景时与社区参考实现一致的默认模型 */
export const MIGU_DEFAULT_LISTEN_MODEL_ID = "701000";

/**
 * 获取当前账号的今日推荐
 * @returns 原始响应 `{ code, info, data }`，data 为页面模板数据
 */
export const mgTodayRecommend: PlatformModule = async () => {
  return requestMiguPersonalized(TODAY_RECOMMEND_PATH);
};

/**
 * 以一首歌为种子获取一批心动模式推荐
 * @param params - `{ songId }`，必须是对应的咪咕歌曲 id
 * @returns 原始响应 `{ code, info, data }`，data 为推荐歌曲列表
 */
export const mgHeartMode: PlatformModule = async (params) => {
  const songId =
    typeof params.songId === "string" || typeof params.songId === "number"
      ? String(params.songId).trim()
      : "";
  if (!songId) {
    throw new PlatformRequestError("心动模式缺少种子歌曲 songId", 400, {
      code: "INVALID_PARAM",
      info: "songId required",
    });
  }
  return requestMiguPersonalized(`${HEART_MODE_PATH}?${buildQuery({ songId })}`);
};

/**
 * 获取当前账号畅听模式的一批推荐
 * @param params - `{ modelId }`，缺省使用 701000
 * @returns 原始响应 `{ code, info, data }`，data 含模型与推荐结果
 */
export const mgListenFreely: PlatformModule = async (params) => {
  const requested =
    typeof params.modelId === "string" || typeof params.modelId === "number"
      ? String(params.modelId).trim()
      : "";
  const modelId = requested || MIGU_DEFAULT_LISTEN_MODEL_ID;
  return requestMiguPersonalized(`${LISTEN_FREELY_PATH}?${buildQuery({ modelId })}`);
};
