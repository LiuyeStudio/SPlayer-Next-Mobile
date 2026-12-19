<script setup lang="ts">
import type { CSSProperties } from "vue";
import type { Platform } from "@shared/types/platform";
import { PLATFORM_THEME } from "@/platform/theme";

const props = withDefaults(
  defineProps<{
    /** 在线平台 */
    platform: Platform;
    /** 底板边长（像素） */
    size?: number;
  }>(),
  { size: 48 },
);

const theme = computed(() => PLATFORM_THEME[props.platform]);
const markStyle = computed<CSSProperties>(() => ({
  width: `${props.size}px`,
  height: `${props.size}px`,
  backgroundColor: theme.value.color,
  color: "#FFFFFF",
  boxShadow: `0 8px 24px -8px ${theme.value.color}80`,
}));
const iconStyle = computed<CSSProperties>(() => {
  const edge = `${Math.max(10, Math.round(props.size * 0.5))}px`;
  return { width: edge, height: edge };
});
</script>

<template>
  <span
    class="inline-flex shrink-0 items-center justify-center rounded-2xl"
    :style="markStyle"
    :data-platform="platform"
    aria-hidden="true"
  >
    <component :is="theme.icon" :style="iconStyle" />
  </span>
</template>
