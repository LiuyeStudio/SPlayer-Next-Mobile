import { buildQuery, fetchJson, PlatformRequestError, type PlatformModule } from "../../http";
import { mgReject } from "./resources";
import { fetchMgSong, mgText } from "./song";

/** 咪咕评论接口主机 */
const COMMENT_HOST = "https://u.musicapp.migu.cn";

/** 评论接口路径 */
const COMMENT_PATH = "/MIGUM3.0/user/comment/stack/v1.0";

/** JSON 对象 */
type JsonRecord = Record<string, unknown>;

/**
 * 仅接受 JSON 对象，其余值转为空对象
 * @param value - 待检查的值
 * @returns JSON 对象
 */
const asRecord = (value: unknown): JsonRecord =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as JsonRecord) : {};

/**
 * 仅保留数组中的 JSON 对象
 * @param value - 待检查的值
 * @returns JSON 对象数组
 */
const asRecords = (value: unknown): JsonRecord[] =>
  Array.isArray(value)
    ? value.filter(
        (item): item is JsonRecord => !!item && typeof item === "object" && !Array.isArray(item),
      )
    : [];

/**
 * 解析非负数量
 * @param value - 接口计数
 * @returns 数量，无法解析时为零
 */
const toCount = (value: unknown): number => {
  const number = Number(mgText(value));
  return Number.isFinite(number) && number >= 0 ? number : 0;
};

/**
 * 解析正整数分页参数
 * @param value - 调用方分页值
 * @param fallback - 缺省值
 * @returns 合法页码或页大小
 */
const positiveNumber = (value: unknown, fallback: number): number => {
  const number = Number(mgText(value));
  return Number.isSafeInteger(number) && number > 0 ? number : fallback;
};

/**
 * 将一条官方评论归一化
 * @param raw - 官方评论对象
 * @returns 统一评论字段
 */
const normalizeComment = (raw: JsonRecord): JsonRecord => {
  const user = asRecord(raw.user);
  const operations = asRecord(raw.opNumItem);
  return {
    id: mgText(raw.commentId),
    content: mgText(raw.commentInfo),
    time: mgText(raw.commentTime),
    userId: mgText(user.userId),
    nickName: mgText(user.nickName),
    avatar: mgText(user.bigIcon) || mgText(user.middleIcon) || mgText(user.smallIcon),
    likedCount: toCount(operations.thumbNum),
    replyCount: toCount(raw.replyTotalCount),
    raw,
  };
};

/**
 * 获取歌曲公开评论
 * @param params - `{ resourceId | contentId | songId, resourceType?, page?, pageSize? }`
 * @returns 评论列表、总数与是否还有下一页
 */
export const mgComment: PlatformModule = async (params) => {
  let resourceId = mgText(params.resourceId ?? params.contentId);
  if (!resourceId) {
    const songId = mgText(params.songId ?? params.id);
    if (!songId) return mgReject("评论查询缺少 resourceId、contentId 或 songId");
    const song = (await fetchMgSong(songId)).songs[0] ?? {};
    resourceId = mgText(song.contentId) || songId;
  }
  const resourceType = mgText(params.resourceType ?? params.type) || "2";
  const pageSize = positiveNumber(params.pageSize ?? params.limit, 20);
  const page = positiveNumber(params.page ?? params.pageNo, 1);
  const offset = Number.isSafeInteger(Number(params.hotCommentStart))
    ? Math.max(0, Number(params.hotCommentStart))
    : (page - 1) * pageSize;
  const query = buildQuery({
    resourceId,
    resourceType,
    pageSize,
    hotCommentStart: offset,
    platformType: "1",
    commentId: "0",
    queryType: "1",
  });
  const response = await fetchJson(`${COMMENT_HOST}${COMMENT_PATH}?${query}`);
  const code = mgText(response.body.code);
  if (code !== "000000") {
    const info = mgText(response.body.info) || mgText(response.body.message) || code;
    throw new PlatformRequestError(`咪咕评论失败：${info}`, response.status, response.body);
  }
  const data = asRecord(response.body.data);
  const comments = asRecords(data.comments).map(normalizeComment);
  const total = toCount(data.commentNums) || comments.length;
  return {
    status: 200,
    body: {
      code: 200,
      comments,
      total,
      hasMore: offset + comments.length < total,
    },
  };
};
