import type { PlayStatsSummary } from "@shared/types/stats";

/** 一条 inline 统计徽标 */
export interface InlineStatBadge {
  /** 徽标标识 */
  key: string;
  /** 徽标文案 */
  text: string;
}

/**
 * 首页问候区 inline 统计徽标
 *
 * 独立拉取 getStatsSummary，汇总为「今天 x 分钟 · 本周 x.x 小时 · 连续 x 天」
 * 的紧凑徽标行；无数据或数值为零的条目不产出徽标
 */
export const useHomeInlineStats = () => {
  const { t } = useI18n();
  const stats = ref<PlayStatsSummary | null>(null);
  /** 首次加载完成前展示骨架 */
  const pending = ref(true);

  /** 今日收听分钟数 */
  const todayMinutes = computed(() => Math.floor((stats.value?.todayListenedMs ?? 0) / 60000));
  /** 本周收听小时数，保留一位小数 */
  const weekHours = computed(() => Math.round((stats.value?.weekListenedMs ?? 0) / 360000) / 10);
  /** 连续收听天数 */
  const streakDays = computed(() => stats.value?.streakDays ?? 0);

  /** 徽标行，无数据时为空数组 */
  const badges = computed<InlineStatBadge[]>(() => {
    const list: InlineStatBadge[] = [];
    if (todayMinutes.value > 0) {
      list.push({ key: "today", text: t("home.inline.today", { minutes: todayMinutes.value }) });
    }
    if (weekHours.value > 0) {
      list.push({ key: "week", text: t("home.inline.week", { hours: weekHours.value }) });
    }
    if (streakDays.value > 0) {
      list.push({ key: "streak", text: t("home.inline.streak", { days: streakDays.value }) });
    }
    return list;
  });

  /** 拉取播放统计汇总 */
  const load = async (): Promise<void> => {
    try {
      stats.value = await window.api.stats.getStatsSummary();
    } catch (error) {
      console.warn("[home] getStatsSummary failed:", error);
    }
    pending.value = false;
  };

  return { badges, pending, load };
};
