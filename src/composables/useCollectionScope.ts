import type { MaybeRefOrGetter } from "vue";

/** 支持本地/云端切换的合集分区 */
export type CollectionSection = "playlist" | "album" | "artist";
/** 分区范围：本地库或当前登录账号的云端收藏 */
export type CollectionScope = "local" | "cloud";

/** 会话级分区范围记忆：跨页面切换与详情页返回时保持上次选择 */
const scopes = reactive<Record<CollectionSection, CollectionScope>>({
  playlist: "local",
  album: "local",
  artist: "local",
});

/**
 * 分区本地/云端切换状态，云端侧在分区页内直接展示账号收藏内容
 * @param section - 分区类型，支持响应式来源
 * @returns 当前范围与切换方法
 */
export const useCollectionScope = (section: MaybeRefOrGetter<CollectionSection>) => {
  const scope = computed(() => scopes[toValue(section)]);

  /**
   * 记住分区范围，页面内容随响应式状态就地切换
   * @param next - 目标范围
   */
  const setScope = (next: CollectionScope): void => {
    scopes[toValue(section)] = next;
  };

  return { scope, setScope };
};
