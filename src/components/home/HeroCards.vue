<script setup lang="ts">
import type { HeroContent } from "@/composables/home/useDailyRecommend";
import HomeSkeleton from "./HomeSkeleton.vue";
import IconLucidePlay from "~icons/lucide/play";
import IconLucideListPlus from "~icons/lucide/list-plus";

withDefaults(
  defineProps<{
    /** 每日推荐卡内容，数据不足时为空 */
    hero: HeroContent | null;
    /** 是否处于加载中，展示骨架 */
    loading?: boolean;
  }>(),
  { loading: false },
);

const emit = defineEmits<{
  /** 每日推荐卡：立即播放 */
  play: [];
  /** 每日推荐卡：加入队列 */
  addQueue: [];
}>();

const { t } = useI18n();

/**
 * 立即播放，阻断冒泡
 * @param event - 点击事件
 */
const onPlay = (event: MouseEvent): void => {
  event.stopPropagation();
  emit("play");
};

/**
 * 加入队列，阻断冒泡
 * @param event - 点击事件
 */
const onAddQueue = (event: MouseEvent): void => {
  event.stopPropagation();
  emit("addQueue");
};
</script>

<template>
  <!-- 加载中展示与成卡同构的骨架：封面块 + 文案条 + 按钮占位 -->
  <HomeSkeleton v-if="loading" kind="hero" />
  <!-- 每日推荐大卡 -->
  <SCard v-else-if="hero" radius="xl" flush class="w-full">
    <div class="flex items-stretch gap-4 p-5 lt-compact:gap-3 lt-compact:p-4">
      <!-- 封面 -->
      <SImg
        :src="hero.cover"
        :alt="hero.title"
        class="size-28 shrink-0 self-center rounded-xl lt-compact:size-24"
      />
      <!-- 信息 -->
      <div class="flex min-w-0 flex-1 flex-col gap-2.5">
        <div class="flex items-center">
          <STag type="default" round size="small">{{ hero.tag }}</STag>
        </div>
        <h2 class="truncate text-xl font-bold text-on-surface lt-compact:text-lg">
          {{ hero.title }}
        </h2>
        <p class="truncate text-sm text-on-surface-variant/70">{{ hero.subtitle }}</p>
        <div class="mt-0.5 flex items-center gap-2">
          <SButton
            type="primary"
            circle
            :size="36"
            :title="t('home.hero.play')"
            :aria-label="t('home.hero.play')"
            @click="onPlay"
          >
            <template #icon><IconLucidePlay /></template>
          </SButton>
          <SButton
            variant="secondary"
            circle
            :size="36"
            :title="t('home.hero.addQueue')"
            :aria-label="t('home.hero.addQueue')"
            @click="onAddQueue"
          >
            <template #icon><IconLucideListPlus /></template>
          </SButton>
        </div>
      </div>
    </div>
  </SCard>
</template>
