/**
 * 咪咕接口名到实现的映射
 *
 * 公开资源接口无需登录；推荐接口仍只读取原生持久罐中的当前账号凭据
 */

import { mgSearch } from "./endpoints/search";
import { mgHeartMode, mgListenFreely, mgTodayRecommend } from "./endpoints/recommend";
import { mgSongDetail } from "./endpoints/song";
import { mgSongUrl } from "./endpoints/songUrl";
import { mgLyric } from "./endpoints/lyric";
import type { PlatformModule, PlatformResponse } from "../http";

/** 全部已实现接口，推荐入口仅对当前登录账号生效 */
const modules: Record<string, PlatformModule> = {
  search: mgSearch,
  song_url: mgSongUrl,
  song_info: mgSongDetail,
  song_detail: mgSongDetail,
  lyric: mgLyric,
  today_recommend: mgTodayRecommend,
  heart_mode: mgHeartMode,
  listen_freely: mgListenFreely,
};

/**
 * 调用咪咕接口
 * @param name - 接口名
 * @param params - 接口参数
 * @returns 状态码与响应体
 */
export const callMigu = async (
  name: string,
  params: Record<string, unknown> = {},
): Promise<PlatformResponse> => {
  const module = Object.prototype.hasOwnProperty.call(modules, name) ? modules[name] : undefined;
  if (!module) throw new Error(`Android 暂不支持该接口：${name}`);
  return module(params);
};
