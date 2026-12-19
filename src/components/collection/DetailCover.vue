<script setup lang="ts">
import type { SImgProps } from "@/components/ui/SImg.vue";
import defaultFallback from "@/assets/images/song.jpg";
import { useDecodedImage } from "@/composables/useDecodedImage";

const props = withDefaults(defineProps<SImgProps>(), {
  fallback: defaultFallback,
  alt: "",
});

const { decoded: loaded, imageRef, handleLoad, handleError } = useDecodedImage(() => props.src);

/**
 * 将函数式 ref 同步给共享解码逻辑，避免模板字符串 ref 在类型检查中不可见
 * @param element - Vue 挂载的原生元素
 */
const setImageRef = (element: unknown): void => {
  imageRef.value = element instanceof HTMLImageElement ? element : null;
};

/** 缩略图本身失效时退回内置占位图，避免播放器持续显示破图 */
const fallbackSrc = ref(props.fallback || defaultFallback);

watch(
  () => props.fallback,
  (value) => {
    fallbackSrc.value = value || defaultFallback;
  },
);

/** 兜底图加载失败时改用内置占位图 */
const handleFallbackError = (): void => {
  if (fallbackSrc.value !== defaultFallback) fallbackSrc.value = defaultFallback;
};
</script>

<template>
  <div class="relative isolate overflow-hidden">
    <img
      v-if="!loaded"
      :src="fallbackSrc"
      :alt="alt"
      class="absolute inset-0 size-full object-cover"
      decoding="async"
      @error="handleFallbackError"
    />
    <img
      v-if="src"
      :ref="setImageRef"
      :key="src"
      :src="src"
      :alt="alt"
      data-cover-image
      class="absolute inset-0 size-full object-cover"
      :style="{ opacity: loaded ? 1 : 0 }"
      loading="eager"
      decoding="async"
      @load="handleLoad"
      @error="handleError"
    />
  </div>
</template>
