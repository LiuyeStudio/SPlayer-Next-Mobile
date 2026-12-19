/**
 * Android 评论适配器
 *
 * 按曲目所属平台筛选内置源与插件实时声明的评论源，不再把 QQ 音乐、酷狗等平台的曲目转搜网易云
 */

import type {
  CommentSource,
  CommentsApi,
  MusicCommentQuery,
  MusicCommentResponse,
} from "@shared/types/comment";
import { PLATFORM_SHORT_NAME } from "@shared/types/platform";
import i18n from "@/i18n";
import {
  fetchPluginComments,
  getPluginCommentSources,
  resolveCommentPlatform,
} from "@/platform/android/plugin-host/comments";
import { fetchNeteaseComments } from "./netease";
import { NETEASE_COMMENT_SOURCE_ID, planCommentQuery } from "./query";

/** 网易云内置源，其它平台仅在存在可真实执行的插件源时提供评论 */
const BUILTIN_SOURCES: readonly CommentSource[] = [
  {
    id: NETEASE_COMMENT_SOURCE_ID,
    name: PLATFORM_SHORT_NAME.netease,
    kind: "builtin",
    platform: "netease",
  },
];

/**
 * 实时列出当前可用的评论源
 * @returns 内置源与已启用插件的可执行评论源
 */
export const listCommentSources = (): CommentSource[] => [
  ...BUILTIN_SOURCES,
  ...getPluginCommentSources(),
];

/**
 * 创建评论适配器
 * @returns 评论 API
 */
export const createCommentsApi = (): CommentsApi => ({
  sources: async () => listCommentSources(),
  get: async (query: MusicCommentQuery): Promise<MusicCommentResponse> => {
    const source = listCommentSources().find((item) => item.id === query.sourceId);
    if (!source) return { ok: false, error: i18n.global.t("comments.unsupported") };
    const trackPlatform = resolveCommentPlatform(query.track);
    if (trackPlatform && source.platform !== trackPlatform) {
      return { ok: false, error: i18n.global.t("comments.unsupported") };
    }
    try {
      if (source.kind === "plugin") {
        return { ok: true, data: await fetchPluginComments(query, source) };
      }
      if (source.id !== NETEASE_COMMENT_SOURCE_ID) {
        return { ok: false, error: i18n.global.t("comments.unsupported") };
      }
      return { ok: true, data: await fetchNeteaseComments(query.track, planCommentQuery(query)) };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
  },
});
