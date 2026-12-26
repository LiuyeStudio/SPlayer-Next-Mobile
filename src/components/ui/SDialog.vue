<script setup lang="ts">
import type { CSSProperties } from "vue";
import { usePopupZIndex } from "@/composables/useZIndex";
import { useResponsiveLayout } from "@/composables/useResponsiveLayout";
import { useSheetDragClose } from "@/composables/useSheetDragClose";

export interface SDialogProps {
  /** 控制打开状态（v-model:open） */
  open?: boolean;
  /** 是否为模态（阻止外部交互） */
  modal?: boolean;
  /** 标题（无障碍必需，不传则隐藏标题区） */
  title?: string;
  /** 描述文本 */
  description?: string;
  /** 是否显示关闭按钮 */
  closable?: boolean;
  /** 封面主题模式（播放器内使用） */
  cover?: boolean;
  /** 宽度，支持 CSS 值（默认 460px） */
  width?: string;
  /** 高度，支持 CSS 值（默认 auto，受 max-h 限制） */
  height?: string;
  /** 铺满视口，移动端用作页面式弹窗 */
  fullscreen?: boolean;
  /** 紧凑视口下以底部抽屉呈现，宽屏保持卡片样式 */
  sheet?: boolean;
  /** 距视口顶部偏移 */
  top?: string;
  /** 内容区自定义样式 */
  contentStyle?: string | CSSProperties;
  /** 首次打开时再挂载内容 */
  lazy?: boolean;
  /** 关闭后销毁内容 */
  destroyOnClose?: boolean;
  /** 自定义固定层级 */
  zIndex?: number;
}

const props = withDefaults(defineProps<SDialogProps>(), {
  modal: true,
  closable: false,
  cover: false,
  width: "460px",
  height: "auto",
  fullscreen: false,
  sheet: false,
  lazy: true,
  destroyOnClose: false,
});

const DESTROY_DELAY_MS = 180;

const containerStyle = computed(() => ({
  width: `min(${props.width}, calc(100vw - 1.5rem))`,
  height: props.height === "auto" ? undefined : props.height,
  // 窄屏卡片同样要避开状态栏与手势条，否则内容被裁掉后无法通过内部滚动看到
  maxHeight:
    props.height === "auto"
      ? "min(85vh, calc(100dvh - var(--safe-top) - var(--safe-bottom) - 1.5rem))"
      : undefined,
  // 居中定位写进内联样式，避免工具类缺失或宽度变化时卡片贴边
  left: "50%",
  top: props.top ?? "50%",
  transform: props.top ? "translateX(-50%)" : "translate(-50%, -50%)",
}));

/** 全屏时覆盖定位与圆角，并留出状态栏与手势条安全区 */
const fullscreenStyle = computed<CSSProperties>(() => ({
  width: "100%",
  height: "100dvh",
  maxHeight: "none",
  top: 0,
  left: 0,
  transform: "none",
  borderRadius: 0,
  paddingTop: "var(--safe-top)",
  paddingBottom: "var(--safe-bottom)",
}));

const emit = defineEmits<{
  "update:open": [value: boolean];
}>();

const isOpen = ref(props.open ?? false);
const mounted = ref((!props.lazy && !props.destroyOnClose) || isOpen.value);
let destroyTimer: ReturnType<typeof setTimeout> | undefined;

const { isCompact } = useResponsiveLayout();

/** 紧凑视口下启用底部抽屉呈现，宽屏保持居中卡片 */
const sheetMode = computed(() => props.sheet && isCompact.value);

const sheetDrag = useSheetDragClose({ onClose: () => setOpen(false) });

/** 紧凑视口下底部抽屉式的定位与安全区，位移交给下拉手势控制 */
const sheetContentStyle = computed<CSSProperties>(() => ({
  width: "100%",
  height: props.height === "auto" ? undefined : props.height,
  maxHeight:
    props.height === "auto"
      ? "min(85vh, calc(100dvh - var(--safe-top)))"
      : "calc(100dvh - var(--safe-top))",
  paddingBottom: "var(--safe-bottom)",
  ...(sheetDrag.sheetStyle.value ?? {}),
}));

/** 抽屉手势仅在抽屉模式下接管触摸，其余场景放行内部滚动 */
const onSheetTouchStart = (event: TouchEvent): void => {
  if (sheetMode.value) sheetDrag.onTouchStart(event);
};
const onSheetTouchMove = (event: TouchEvent): void => {
  if (sheetMode.value) sheetDrag.onTouchMove(event);
};
const onSheetTouchEnd = (): void => {
  if (sheetMode.value) sheetDrag.onTouchEnd();
};
const onSheetTouchCancel = (): void => {
  if (sheetMode.value) sheetDrag.onTouchCancel();
};

const { zIndex: activeZIndex, onOpenChange } = usePopupZIndex(toRef(props, "zIndex"));

/** 更新内容挂载状态与动态层级 */
const syncMounted = (open: boolean): void => {
  if (destroyTimer) {
    clearTimeout(destroyTimer);
    destroyTimer = undefined;
  }

  onOpenChange(open);

  if (open) {
    mounted.value = true;
    return;
  }

  if (!props.destroyOnClose) return;

  destroyTimer = setTimeout(() => {
    mounted.value = false;
    destroyTimer = undefined;
  }, DESTROY_DELAY_MS);
};

watch(
  () => props.open,
  (val) => {
    if (val !== undefined) isOpen.value = val;
  },
);

watch(isOpen, syncMounted, { immediate: true });

onBeforeUnmount(() => {
  if (destroyTimer) clearTimeout(destroyTimer);
});

const setOpen = (val: boolean): void => {
  isOpen.value = val;
  emit("update:open", val);
};
</script>

<template>
  <DialogRoot :open="isOpen" :modal="modal" @update:open="setOpen">
    <!-- 触发器插槽-->
    <DialogTrigger v-if="$slots.trigger" as-child>
      <slot name="trigger" />
    </DialogTrigger>

    <DialogPortal v-if="mounted">
      <!-- 遮罩层-->
      <DialogOverlay
        data-dialog-overlay
        :style="{ zIndex: activeZIndex }"
        :class="[
          'fixed inset-0 data-[state=open]:animate-overlay-in data-[state=closed]:animate-overlay-out',
          cover ? 'bg-black/50' : 'bg-black/40',
        ]"
        @touchstart="onSheetTouchStart"
        @touchmove="onSheetTouchMove"
        @touchend="onSheetTouchEnd"
        @touchcancel="onSheetTouchCancel"
      />
      <DialogContent
        data-dialog-content
        :data-dialog-page="fullscreen || undefined"
        :data-dialog-sheet="sheetMode || undefined"
        :style="[
          fullscreen ? fullscreenStyle : sheetMode ? sheetContentStyle : containerStyle,
          { zIndex: activeZIndex },
        ]"
        :class="[
          fullscreen
            ? 'fixed'
            : sheetMode
              ? 'fixed bottom-0 left-0 right-0 top-auto'
              : 'fixed left-1/2 -translate-x-1/2',
          fullscreen ? '' : sheetMode ? '' : top ? '' : 'top-1/2 -translate-y-1/2',
          fullscreen
            ? 'overflow-hidden'
            : sheetMode
              ? 'overflow-hidden rounded-t-3xl shadow-xl'
              : 'rounded-xl shadow-xl overflow-hidden',
          'flex flex-col',
          fullscreen
            ? ''
            : sheetMode
              ? 'data-[state=open]:animate-sheet-in data-[state=closed]:animate-sheet-out'
              : top
                ? 'data-[state=open]:animate-dialog-in-top data-[state=closed]:animate-dialog-out-top'
                : 'data-[state=open]:animate-dialog-in data-[state=closed]:animate-dialog-out',
          'focus:outline-none',
          sheetMode
            ? cover
              ? 'border-t border-t-solid border-cover/15 bg-cover/10 backdrop-blur-2xl backdrop-saturate-160 text-cover'
              : 'border-t border-t-solid border-outline-variant/30 bg-surface-alt backdrop-blur-2xl text-on-surface'
            : cover
              ? 'bg-black/55 backdrop-blur-xl backdrop-saturate-160 border border-solid border-white/10 text-cover'
              : 'bg-surface-alt border border-solid border-outline-variant/30 text-on-surface',
        ]"
        @touchstart="onSheetTouchStart"
        @touchmove="onSheetTouchMove"
        @touchend="onSheetTouchEnd"
        @touchcancel="onSheetTouchCancel"
      >
        <!-- 抽屉把手，整块区域均可发起下拉关闭 -->
        <div
          v-if="sheetMode"
          data-dialog-handle
          class="shrink-0 flex justify-center pt-3 pb-1 touch-none"
        >
          <span class="h-1 w-12 rounded-full" :class="cover ? 'bg-cover/35' : 'bg-on-surface/25'" />
        </div>
        <!-- 标题 + 描述，右侧供页面挂刷新一类的头部操作 -->
        <div
          v-if="title"
          data-dialog-header
          class="shrink-0 px-5 pt-4 pb-3"
          :class="closable ? 'pr-12' : undefined"
        >
          <div class="flex items-center justify-between gap-3">
            <div class="min-w-0">
              <DialogTitle class="text-lg font-semibold">{{ title }}</DialogTitle>
              <DialogDescription
                v-if="description"
                :class="['text-xs mt-1', cover ? 'text-cover/50' : 'text-on-surface/50']"
              >
                {{ description }}
              </DialogDescription>
              <DialogDescription v-else class="sr-only">{{ title }}</DialogDescription>
            </div>
            <slot name="header-actions" />
          </div>
        </div>
        <!-- 无障碍-->
        <template v-else>
          <DialogTitle class="sr-only">Dialog</DialogTitle>
          <DialogDescription class="sr-only" />
        </template>
        <!-- 内容 -->
        <div
          data-dialog-body
          class="flex-1 min-h-0 overflow-y-auto text-sm overscroll-contain [-webkit-overflow-scrolling:touch]"
          :class="[
            height === 'auto' && 'px-5',
            height === 'auto' && !title && 'pt-4',
            height === 'auto' && !$slots.footer && 'pb-4',
          ]"
          :style="contentStyle"
        >
          <slot />
        </div>
        <!-- 底部操作 -->
        <div
          v-if="$slots.footer || (!fullscreen && !sheetMode)"
          data-dialog-footer
          class="shrink-0 px-5 pt-3 pb-4 flex items-center justify-end gap-2"
        >
          <slot
            v-if="$slots.footer"
            name="footer"
            :close="() => setOpen(false)"
            :sheet="sheetMode"
          />
          <SButton v-else-if="!sheetMode" variant="filled" size="small" @click="setOpen(false)">
            关闭
          </SButton>
        </div>
        <!-- 关闭按钮 -->
        <DialogClose v-if="closable" as-child>
          <button
            data-dialog-close
            type="button"
            aria-label="关闭"
            :class="[
              'absolute right-2.5 top-[max(0.625rem,calc(var(--safe-top)+0.5rem))]',
              'grid place-items-center size-8 lt-compact:size-10 rounded-full transition-colors duration-150',
              'outline-none focus-visible:ring-2 focus-visible:ring-primary/60',
              cover
                ? 'text-cover/55 hover:text-cover hover:bg-white/12 active:bg-white/20'
                : 'text-on-surface/40 hover:text-on-surface hover:bg-on-surface/8 active:bg-on-surface/14',
            ]"
          >
            <IconLucideX :size="18" :stroke-width="2" />
          </button>
        </DialogClose>
      </DialogContent>
    </DialogPortal>
  </DialogRoot>
</template>
