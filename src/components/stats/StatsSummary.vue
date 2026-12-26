<script setup lang="ts">
import type { Component } from "vue";
import type { PlayStatsSummary } from "@shared/types/stats";
import IconLucideClock from "~icons/lucide/clock";

const props = defineProps<{
  /** 播放统计汇总（含今日 / 本周时长与连续天数） */
  summary: PlayStatsSummary | null;
}>();

const { t } = useI18n();

/** 汇总卡片 */
interface SummaryCard {
  key: string;
  icon: Component;
  /** 主数字 */
  value: string;
  /** 主数字单位 */
  unit?: string;
  /** 第二段数字 */
  value2?: string;
  /** 第二段数字单位 */
  unit2?: string;
}

/**
 * 收听时长拆分为小时和分钟，不足一小时以分钟为主数字
 * @param ms - 收听时长（毫秒）
 * @returns 小时与分钟
 */
const formatListenedParts = (ms: number): { hours: number; minutes: number } => {
  const totalMin = Math.floor(ms / 60000);
  return { hours: Math.floor(totalMin / 60), minutes: totalMin % 60 };
};

/**
 * 收听时长转为卡片数据，不足一小时只显示分钟
 * @param ms - 收听时长（毫秒）
 * @returns 数值与单位
 */
const durationCard = (ms: number): Pick<SummaryCard, "value" | "unit" | "value2" | "unit2"> => {
  const parts = formatListenedParts(ms);
  if (parts.hours === 0) return { value: String(parts.minutes), unit: "m" };
  return { value: String(parts.hours), unit: "h", value2: String(parts.minutes), unit2: "m" };
};

/** 顶部汇总卡片 */
const summaryCards = computed<SummaryCard[]>(() => {
  const data = props.summary;
  return [
    {
      key: "todayListened",
      icon: IconLucideClock,
      ...(data ? durationCard(data.todayListenedMs) : { value: "--" }),
    },
    {
      key: "weekListened",
      icon: IconLucideClock,
      ...(data ? durationCard(data.weekListenedMs) : { value: "--" }),
    },
  ];
});
</script>

<template>
  <div class="grid grid-cols-2 gap-5 lg:grid-cols-2">
    <SCard
      v-for="card in summaryCards"
      :key="card.key"
      radius="xl"
      class="relative overflow-hidden"
    >
      <!-- 衬底图标 -->
      <component
        :is="card.icon"
        class="pointer-events-none absolute -right-2 -bottom-3 size-18 -rotate-14 text-primary/20"
      />
      <div class="relative flex h-full flex-col justify-between">
        <div class="flex items-baseline gap-0.5">
          <span class="text-3xl font-bold leading-none text-on-surface tabular-nums">
            {{ card.value }}
          </span>
          <span v-if="card.unit" class="text-sm font-medium text-on-surface-variant/70">
            {{ card.unit }}
          </span>
          <template v-if="card.value2 !== undefined">
            <span class="text-3xl font-bold leading-none text-on-surface tabular-nums">
              {{ card.value2 }}
            </span>
            <span v-if="card.unit2" class="text-sm font-medium text-on-surface-variant/70">
              {{ card.unit2 }}
            </span>
          </template>
        </div>
        <div class="truncate text-xs mt-1 text-on-surface-variant/50">
          {{ t(`stats.${card.key}`) }}
        </div>
      </div>
    </SCard>
  </div>
</template>
