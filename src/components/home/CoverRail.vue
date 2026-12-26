<script setup lang="ts">
import type { CoverItem } from "@/types/artist";
import CoverCard from "@/components/list/CoverCard.vue";
import CoverList from "@/components/list/CoverList.vue";
import SectionHeader from "./SectionHeader.vue";
import HomeSkeleton from "./HomeSkeleton.vue";
import { useResponsiveLayout } from "@/composables/useResponsiveLayout";

const props = withDefaults(
  defineProps<{
    /** 区块标题 */
    title: string;
    /** 区块副标题 */
    subtitle?: string;
    /** 封面卡片数据 */
    items: CoverItem[];
    /** 卡片类型，artist 为圆头像 */
    type?: "default" | "artist";
    /** 是否处于加载中，展示骨架 */
    loading?: boolean;
  }>(),
  { type: "default", loading: false },
);

const emit = defineEmits<{ click: [item: CoverItem] }>();

const { isCompact } = useResponsiveLayout();

/** 桌面端网格的单项最小宽度 */
const gridMinSize = computed(() => (props.type === "artist" ? 120 : 140));
</script>

<template>
  <section class="flex flex-col gap-3">
    <SectionHeader :title="title" :subtitle="subtitle" />
    <HomeSkeleton v-if="loading" kind="rail" />
    <CoverList
      v-else-if="!isCompact"
      :items="items"
      :type="type"
      :min-size="gridMinSize"
      :virtual="false"
      :gap="16"
      @click="emit('click', $event)"
    />
    <!-- 移动端原生横向滚动，每卡约 38vw 露边，不劫持页面纵向手势 -->
    <div
      v-else
      class="-mx-4 flex gap-3 overflow-x-auto overscroll-x-contain px-4 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
    >
      <div v-for="item in items" :key="item.id" class="w-[38vw] shrink-0">
        <CoverCard :item="item" :type="type" @click="emit('click', item)" />
      </div>
    </div>
  </section>
</template>
