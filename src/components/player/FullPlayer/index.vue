<script setup lang="ts">
import type { Component } from "vue";
import type { PlayerLayout } from "@/types/settings";
import type { SheetDragSync } from "@/composables/useSheetDragClose";
import { useStatusStore } from "@/stores/status";
import { useSettingsStore } from "@/stores/settings";
import { useImmersiveMode } from "@/composables/useImmersiveMode";
import { useResponsiveLayout } from "@/composables/useResponsiveLayout";
import { playerTransitionActive, switchPlayerLayout } from "@/services/playerTransition";
import { fullPlayerContextKey } from "./context";
import ClassicLayout from "./layouts/standard/ClassicLayout.vue";
import FullCoverLayout from "./layouts/standard/FullCoverLayout.vue";
import FullLyricLayout from "./layouts/standard/FullLyricLayout.vue";
import AppleLayout from "./layouts/apple/AppleLayout.vue";
import MobileLayout from "./layouts/mobile/MobileLayout.vue";

/** 布局设置与布局组件的对应关系 */
const LAYOUTS: Record<PlayerLayout, Component> = {
  classic: ClassicLayout,
  fullCover: FullCoverLayout,
  fullLyric: FullLyricLayout,
  apple: AppleLayout,
};

const status = useStatusStore();
const settings = useSettingsStore();
const { isPlaying, isPlayerExpanded } = storeToRefs(status);

const lyricMounted = ref(false);
const lyricReady = ref(false);
const contentPrepared = ref(false);
const playerVisible = ref(false);
const visualizerMounted = ref(false);
let visualizerIdle = 0;
const visibility = useDocumentVisibility();

const contentActive = computed(
  () => isPlayerExpanded.value && contentPrepared.value && visibility.value === "visible",
);

/** 实际渲染的布局，与设置解耦以便在切换前截取旧快照 */
const layout = ref(settings.player.layout);
watch(
  () => settings.player.layout,
  (value) => switchPlayerLayout(() => (layout.value = value)),
  { flush: "sync" },
);

/** 歌词首帧就绪后在空闲时段创建可视化，避免布局测量与 WebGL 初始化争抢一帧 */
const scheduleVisualizers = (): void => {
  if (
    visualizerIdle ||
    visualizerMounted.value ||
    playerTransitionActive.value ||
    !isPlayerExpanded.value ||
    visibility.value !== "visible"
  ) {
    return;
  }
  visualizerIdle = requestIdleCallback(
    () => {
      visualizerIdle = 0;
      if (
        isPlayerExpanded.value &&
        !playerTransitionActive.value &&
        visibility.value === "visible"
      ) {
        visualizerMounted.value = true;
      }
    },
    { timeout: 500 },
  );
};

/** 歌词完成首次布局后安排可视化初始化 */
const onLyricReady = (): void => {
  if (!isPlayerExpanded.value) return;
  lyricReady.value = true;
  scheduleVisualizers();
};

watch(visibility, (value) => {
  if (value === "visible" && lyricReady.value) scheduleVisualizers();
});

/** 每次展开只初始化一次歌词，复用已挂载内容处理快速收起再展开 */
const preparePlayerContent = (): void => {
  if (contentPrepared.value) return;
  contentPrepared.value = true;
  lyricMounted.value = true;
  nextTick(() => {
    if (isPlayerExpanded.value && lyricReady.value) scheduleVisualizers();
  });
};

/** 展开前仅显示静态背景与封面 */
const onBeforeEnter = (): void => {
  resetSheetDrag();
  playerVisible.value = true;
  contentPrepared.value = false;
};

/** 普通过渡完成后准备内容，共享过渡由快照结束驱动 */
const onAfterEnter = (): void => {
  if (!isPlayerExpanded.value || playerTransitionActive.value) return;
  preparePlayerContent();
};

watch(
  playerTransitionActive,
  (active, previous, onCleanup) => {
    if (active || !previous || !isPlayerExpanded.value) return;
    // 动画结束后再加载歌词引擎，避免解析抢占动画帧
    const idle = requestIdleCallback(
      () => {
        if (!playerTransitionActive.value && isPlayerExpanded.value) preparePlayerContent();
      },
      { timeout: 300 },
    );
    onCleanup(() => cancelIdleCallback(idle));
  },
  { immediate: true },
);

const sheetDrag: SheetDragSync = {
  offset: ref(0),
  dragging: ref(false),
  closing: ref(false),
};

/** 未达标回弹中：保留 220ms 内联过渡让面板从当前位移滑回原位 */
const sheetSettling = ref(false);
let settleTimer: ReturnType<typeof setTimeout> | undefined;

watch(sheetDrag.offset, (value, previous) => {
  // 收起结束后的复位也会把位移清零，但面板已离场，不需要回弹过渡
  if (!playerVisible.value) return;
  // 拖动结束且回到 0 才是回弹；收起走 closing 分支不经过这里
  if (value === 0 && previous > 0 && !sheetDrag.dragging.value && !sheetDrag.closing.value) {
    sheetSettling.value = true;
    settleTimer = setTimeout(() => {
      settleTimer = undefined;
      sheetSettling.value = false;
    }, DRAG_SETTLE_MS + 40);
  } else {
    clearSettleTimer();
  }
});

/** 复位共享手势状态，重新展开时不残留位移 */
const resetSheetDrag = (): void => {
  sheetDrag.offset.value = 0;
  sheetDrag.dragging.value = false;
  sheetDrag.closing.value = false;
  sheetSettling.value = false;
};

/** 收起动画期间钉在面板上的安全区取值 */
const frozenInsetStyle = ref<Record<string, string> | null>(null);

/**
 * 读取根元素上当前生效的安全区变量
 * @param name - CSS 变量名
 * @returns 变量取值，未设置时按 0 处理
 */
const readSafeAreaVar = (name: string): string => {
  const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return value || "0px";
};

/** 收起前取消可视化初始化，歌词随 contentActive 冻结 */
const onBeforeLeave = (): void => {
  cancelIdleCallback(visualizerIdle);
  visualizerIdle = 0;
  clearSettleTimer();
  // 收起瞬间原生会恢复系统栏，根上的 --safe-top/--safe-bottom 从 0 跳回真实高度；
  // 把收起前的取值钉在面板上，顶栏内边距与两个页面的占位在整段动画里保持不动
  frozenInsetStyle.value = {
    "--safe-top": readSafeAreaVar("--safe-top"),
    "--safe-bottom": readSafeAreaVar("--safe-bottom"),
  };
};

/** 收起结束后卸载歌词与可视化，并放开安全区与手势位移 */
const onAfterLeave = (): void => {
  playerVisible.value = false;
  lyricMounted.value = false;
  lyricReady.value = false;
  visualizerMounted.value = false;
  frozenInsetStyle.value = null;
  resetSheetDrag();
};

onBeforeUnmount(() => {
  cancelIdleCallback(visualizerIdle);
  clearSettleTimer();
});

const { immersive, onPlayerMouseEnter, onPlayerMouseLeave, onMainMove, onBarEnter, onBarLeave } =
  useImmersiveMode(isPlayerExpanded);

const { isCompact } = useResponsiveLayout();

/** 窄屏统一使用双页移动端布局，桌面四种布局保持原有选择 */
const activeLayout = computed(() => (isCompact.value ? MobileLayout : LAYOUTS[layout.value]));

/** 未达关闭阈值时面板滑回原位的时长，需与内联过渡保持一致 */
const DRAG_SETTLE_MS = 220;
/** 松手后滑出屏幕的时长，需与离场过渡的 duration-500 保持一致 */
const DRAG_CLOSE_MS = 500;

/** 面板拖动样式，由布局层手势的共享位移驱动，背景与内容随之一起移动 */
const panelStyle = computed<Record<string, string> | undefined>(() => {
  if (!isCompact.value) return undefined;
  if (sheetDrag.closing.value) {
    // 从松手时的位移接着滑出，不换手给离场类，避免中间有一帧跳回原位
    return {
      transform: "translate3d(0, 100%, 0)",
      willChange: "transform",
      transition: `transform ${DRAG_CLOSE_MS}ms cubic-bezier(0.7, 0, 0.3, 1)`,
    };
  }
  if (!sheetDrag.dragging.value && !sheetSettling.value && sheetDrag.offset.value === 0) {
    return undefined;
  }
  return {
    transform: `translate3d(0, ${sheetDrag.offset.value}px, 0)`,
    // 单次手势内只提升一次图层，位移全程走合成层，不触碰布局属性
    willChange: "transform",
    transition: sheetDrag.dragging.value
      ? "none"
      : `transform ${DRAG_SETTLE_MS}ms cubic-bezier(0.22, 0.61, 0.36, 1)`,
  };
});

/** 清除回弹结束计时 */
const clearSettleTimer = (): void => {
  if (settleTimer === undefined) return;
  clearTimeout(settleTimer);
  settleTimer = undefined;
};

provide(fullPlayerContextKey, {
  immersive,
  lyricMounted,
  contentActive,
  onLyricReady,
  onBarEnter,
  onBarLeave,
  sheetDrag,
});
</script>

<template>
  <Teleport to="body">
    <Transition
      appear
      :css="!playerTransitionActive"
      enter-active-class="transition-transform duration-500 ease-[cubic-bezier(0.7,0,0.3,1)]"
      leave-active-class="transition-transform duration-500 ease-[cubic-bezier(0.7,0,0.3,1)]"
      enter-from-class="translate-y-full"
      leave-to-class="translate-y-full"
      @after-enter="onAfterEnter"
      @before-enter="onBeforeEnter"
      @before-leave="onBeforeLeave"
      @after-leave="onAfterLeave"
    >
      <div
        v-show="isPlayerExpanded"
        class="player-panel fixed inset-0 z-200 overflow-hidden text-cover"
        :class="immersive ? 'cursor-none [&_*]:!cursor-none' : ''"
        :style="[frozenInsetStyle, panelStyle]"
        style="--lp-color: rgb(var(--s-cover))"
        @mouseenter="onPlayerMouseEnter"
        @mousemove="onMainMove"
        @mouseleave="onPlayerMouseLeave"
      >
        <PlayerBackground :visible="playerVisible" :active="visualizerMounted" />
        <BottomSpectrum
          v-if="isPlayerExpanded && visualizerMounted && settings.player.enableSpectrum"
          :show="isPlaying && immersive"
        />
        <component :is="activeLayout" />
      </div>
    </Transition>
  </Teleport>
</template>
