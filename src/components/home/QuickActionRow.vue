<script setup lang="ts">
import type { Component } from "vue";

/** 快捷入口条目 */
export interface QuickActionItem {
  /** 图标组件 */
  icon: Component;
  /** 入口文案 */
  title: string;
  /** 点击行为 */
  run: () => void;
}

defineProps<{ actions: QuickActionItem[] }>();
</script>

<template>
  <!-- 平板及以上视口居中排布，手机两端对齐铺满 -->
  <nav class="flex items-start justify-center gap-10 lt-md:justify-between lt-md:gap-0">
    <button
      v-for="action in actions"
      :key="action.title"
      :aria-label="action.title"
      class="group flex w-16 flex-col items-center gap-1.5 rounded-2xl outline-none focus-visible:ring-2 focus-visible:ring-primary/50 md:w-20"
      @click="action.run()"
    >
      <span
        class="flex size-12 items-center justify-center rounded-full bg-primary/10 text-primary transition-colors duration-200 group-hover:bg-primary/20 group-active:bg-primary/25"
      >
        <component :is="action.icon" class="size-6" />
      </span>
      <span class="max-w-full truncate text-[11px] leading-tight text-on-surface-variant">
        {{ action.title }}
      </span>
    </button>
  </nav>
</template>
