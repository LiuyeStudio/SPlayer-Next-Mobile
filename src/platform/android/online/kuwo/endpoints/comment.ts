/**
 * 酷我歌曲评论与热门评论
 */

import { kwMusicRidOf } from "@shared/utils/platformIds";
import { fetchJson, PlatformRequestError, type PlatformModule } from "../../http";
import { pageOf, pickText, requireParam } from "../params";
import { KUWO_WEB_UA } from "../web";

/** 评论接口地址 */
const COMMENT_URL = "https://comment.kuwo.cn/com.s";

/**
 * 请求官方评论接口
 * @param params - 资源 rid、page/pn、rows/limit/pageSize、digest、uid
 * @param type - get_comment 或 get_rec_comment
 * @returns 官方评论响应体
 */
const fetchComments = async (
  params: Record<string, unknown>,
  type: "get_comment" | "get_rec_comment",
): Promise<{ status: number; body: Record<string, unknown> }> => {
  const rid = kwMusicRidOf(requireParam("rid", params.rid, params.id, params.sid, params.mid));
  if (!rid) throw new PlatformRequestError("缺少有效的 rid", 400, { code: 400 });
  const { pn, rn } = pageOf(params, 20);
  const digest = pickText(params.digest, "15");
  const uid = pickText(params.uid, "0");
  const query = new URLSearchParams({
    type,
    f: "web",
    page: String(pn),
    rows: String(rn),
    digest,
    sid: rid,
    uid,
    prod: "newWeb",
  });
  const { status, body } = await fetchJson(`${COMMENT_URL}?${query}`, {
    "User-Agent": KUWO_WEB_UA,
    Referer: "https://www.kuwo.cn/",
  });
  if (body.result && body.result !== "ok") {
    throw new PlatformRequestError("酷我官方评论接口返回失败", 502, {
      result: body.result,
    });
  }
  return { status, body };
};

/**
 * 歌曲全部评论
 * @param params - rid/id/sid/mid 与 page/pn/offset、rows/limit/pageSize
 * @returns 官方 rows、total、totalPage 等字段
 */
export const kwComments: PlatformModule = (params) => fetchComments(params, "get_comment");

/**
 * 歌曲热门评论
 * @param params - rid/id/sid/mid 与 page/pn、rows/limit/pageSize
 * @returns 官方 rows、total 等字段
 */
export const kwHotComments: PlatformModule = (params) => fetchComments(params, "get_rec_comment");
