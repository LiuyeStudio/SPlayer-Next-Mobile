/**
 * 咪咕个性化推荐调用入口
 *
 * 仅转发当前咪咕账号的推荐响应；未登录或凭据失效由适配层明确拒绝，
 * 这里不把空结果替换成匿名推荐，也不跨平台回落到网易云
 */

import { miguCall } from "@/apis/migu";

/** 咪咕业务响应外壳，data 结构随推荐场景不同 */
export interface MiguRecommendResult<T = unknown> {
  code: string;
  info?: string;
  data?: T;
}

/** 心动模式推荐批次 */
export interface MiguHeartModeParams {
  /** 咪咕歌曲 id，作为本次推荐的种子 */
  songId: string;
}

/** 畅听模式推荐批次 */
export interface MiguListenFreelyParams {
  /** 场景模型 id，缺省为 701000 */
  modelId?: string;
}

/**
 * 获取当前咪咕账号的今日推荐
 * @returns 今日推荐页面模板的原始 data
 */
export const fetchMiguTodayRecommend = (): Promise<MiguRecommendResult> =>
  miguCall<MiguRecommendResult>("today_recommend");

/**
 * 获取当前咪咕账号的心动模式推荐批次
 * @param params - 种子歌曲
 * @returns 推荐歌曲列表的原始 data
 */
export const fetchMiguHeartMode = (params: MiguHeartModeParams): Promise<MiguRecommendResult> =>
  miguCall<MiguRecommendResult>("heart_mode", { songId: params.songId });

/**
 * 获取当前咪咕账号的畅听模式推荐批次
 * @param params - 可选场景模型
 * @returns 推荐结果的原始 data
 */
export const fetchMiguListenFreely = (
  params: MiguListenFreelyParams = {},
): Promise<MiguRecommendResult> =>
  miguCall<MiguRecommendResult>("listen_freely", { modelId: params.modelId });
