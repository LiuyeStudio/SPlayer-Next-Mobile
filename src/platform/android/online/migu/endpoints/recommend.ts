/**
 * 咪咕个性化推荐接口
 *
 * 三个入口都只接受原生持久罐中的当前账号凭据，不接受渲染层传入的
 * pacmtoken；接口原始 data 随响应返回，由渲染层按页面场景映射
 */

import { buildQuery, fetchJson, PlatformRequestError, type PlatformModule } from "../../http";
import { normalizeMiguTrack } from "../normalize";
import { requestMiguPersonalized } from "../session";
import { mgReject, normalizeMiguPlaylist } from "./resources";
import { mgText } from "./song";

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

/** 公开推荐歌曲接口主机 */
const RECOMMEND_HOST = "https://app.c.nf.migu.cn";

/** 公开推荐歌曲路径 */
const PUBLIC_RECOMMEND_PATH = "/pc/resource-dataloader/recommend-song/v1.0";

/** 公开推荐接口要求的匿名设备标识，与搜索模块使用的公开标识一致 */
const RECOMMEND_DEVICE_ID = "963B7AA0D21511ED807EE5846EC87D20";

/**
 * 调用公开推荐接口并校验业务码
 * @param path - 接口路径与查询串
 * @returns 官方 data 字段
 */
const fetchRecommend = async (path: string): Promise<unknown> => {
  const response = await fetchJson(`${RECOMMEND_HOST}${path}`, {
    deviceId: RECOMMEND_DEVICE_ID,
    recommendstatus: "1",
  });
  const code = mgText(response.body.code);
  if (code !== "000000") {
    const info = mgText(response.body.info) || mgText(response.body.message) || code;
    throw new PlatformRequestError(`咪咕推荐失败：${info}`, response.status, response.body);
  }
  return response.body.data;
};

/**
 * 仅保留数组中的 JSON 对象
 * @param value - 待检查的值
 * @returns JSON 对象数组
 */
const recommendRecords = (value: unknown): Record<string, unknown>[] =>
  Array.isArray(value)
    ? value.filter(
        (item): item is Record<string, unknown> =>
          !!item && typeof item === "object" && !Array.isArray(item),
      )
    : [];

/**
 * 解析正整数推荐数量
 * @param value - 调用方数量
 * @param fallback - 缺省数量
 * @returns 推荐数量
 */
const recommendSize = (value: unknown, fallback: number): number => {
  const number = Number(mgText(value));
  return Number.isSafeInteger(number) && number > 0 ? number : fallback;
};

/**
 * 构造歌曲推荐响应并附带可播放的统一曲目
 * @param scene - 统一场景名
 * @param songs - 官方歌曲列表
 * @returns 推荐响应
 */
const recommendSongsResponse = (
  scene: string,
  songs: Record<string, unknown>[],
): { status: number; body: Record<string, unknown> } => ({
  status: 200,
  body: {
    code: 200,
    scene,
    songs,
    tracks: songs.map(normalizeMiguTrack),
  },
});

/**
 * 获取匿名公开推荐或推荐歌单，不读写账号 Cookie
 * @param params - `{ scene: "today" | "daily" | "personalFm" | "fm" | "heart" | "heartMode" | "home", size?, songId?, seedSongId? }`
 * @returns 官方歌曲与统一曲目，或首页推荐歌单
 */
export const mgRecommend: PlatformModule = async (params) => {
  const requestedScene = mgText(params.scene ?? params.type ?? "daily");
  if (requestedScene === "today" || requestedScene === "daily") {
    const size = recommendSize(params.size, 20);
    const action = mgText(params.action) || "1";
    const data = await fetchRecommend(
      `${PUBLIC_RECOMMEND_PATH}?${buildQuery({ scene: "TODAY_RECOMMEND", action, size })}`,
    );
    const songs = recommendRecords((data as Record<string, unknown> | undefined)?.songItemList);
    return recommendSongsResponse("daily", songs);
  }
  if (
    requestedScene === "personalFm" ||
    requestedScene === "personal_fm" ||
    requestedScene === "fm"
  ) {
    if (params.size !== undefined && mgText(params.size)) {
      return mgReject("personalFm 官方匿名每次固定返回 5 首，不支持 size");
    }
    const data = await fetchRecommend(
      `${PUBLIC_RECOMMEND_PATH}?${buildQuery({
        scene: "PRIVATE_FM",
        algorithm: "v1",
        action: 1,
      })}`,
    );
    const songs = recommendRecords((data as Record<string, unknown> | undefined)?.songItemList);
    return recommendSongsResponse("personalFm", songs);
  }
  if (
    requestedScene === "heart" ||
    requestedScene === "heartMode" ||
    requestedScene === "heart_mode"
  ) {
    const songId = mgText(params.songId ?? params.seedSongId);
    if (!songId) return mgReject("心动模式缺少种子歌曲 songId");
    const data = await fetchRecommend(
      `/MIGUM3.0/resource-dataloader/recommend-song-listen/v1.0?${buildQuery({ songId })}`,
    );
    const songs = recommendRecords(data);
    return recommendSongsResponse("heart", songs);
  }
  if (requestedScene === "home") {
    const data = await fetchRecommend(
      `/MIGUM3.0/resource-dataloader/recommend-playlist/v1.0?${buildQuery({
        scene: "recommend_playlist",
      })}`,
    );
    const list = recommendRecords((data as Record<string, unknown> | undefined)?.playLists);
    const playlists = list.map((item) => {
      const playlist = item.simpleMusicListItem as Record<string, unknown> | undefined;
      const normalized = normalizeMiguPlaylist(
        mgText(playlist?.musicListId),
        playlist && typeof playlist === "object" && !Array.isArray(playlist) ? playlist : {},
        item.recReason,
      );
      return normalized;
    });
    return { status: 200, body: { code: 200, scene: "home", playlists } };
  }
  return {
    status: 501,
    body: { code: 501, message: `咪咕推荐暂不支持场景：${requestedScene}` },
  };
};
