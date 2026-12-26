<script setup lang="ts">
import IconLucideChevronRight from "~icons/lucide/chevron-right";

const { t } = useI18n();

withDefaults(
  defineProps<{
    /** 区块标题 */
    title: string;
    /** 区块副标题 */
    subtitle?: string;
    /** 是否展示右侧「查看全部」，无对应页面时省略 */
    showMore?: boolean;
  }>(),
  { showMore: false },
);

const emit = defineEmits<{ more: [] }>();
</script>

<template>
  <div class="flex items-end justify-between gap-3">
    <div class="min-w-0">
      <h3 class="text-lg font-semibold text-on-surface">{{ title }}</h3>
      <p v-if="subtitle" class="mt-0.5 truncate text-xs text-on-surface-variant/50">
        {{ subtitle }}
      </p>
    </div>
    <button
      v-if="showMore"
      class="flex shrink-0 items-center gap-0.5 pb-0.5 text-xs font-medium text-primary transition-opacity duration-200 hover:opacity-80"
      @click="emit('more')"
    >
      {{ t("home.viewAll") }}
      <IconLucideChevronRight class="size-3.5" />
    </button>
  </div>
</template>
