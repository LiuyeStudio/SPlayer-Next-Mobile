<script setup lang="ts">
import type { DropdownMenuItem } from "./SDropdownMenu.vue";
import { usePopupZIndex } from "@/composables/useZIndex";
import { useResponsiveLayout } from "@/composables/useResponsiveLayout";
import { useSheetDragClose } from "@/composables/useSheetDragClose";
import { registerAndroidDismiss } from "@/composables/useAndroidDismissStack";

const props = withDefaults(
  defineProps<{
    /** 菜单项列表 */
    items: DropdownMenuItem[];
    /** 对齐方式 */
    alignOffset?: number;
    /** 触摸长按多久后打开菜单（毫秒），默认沿用 reka-ui 的 700 */
    pressOpenDelay?: number;
    /** 紧凑视口下改为底部抽屉呈现，宽屏保持锚定弹层 */
    sheet?: boolean;
    /** 抽屉子页头部展示的歌曲信息（封面/歌名/作者） */
    sheetHeader?: { cover?: string; title?: string; subtitle?: string };
  }>(),
  {
    alignOffset: 0,
    pressOpenDelay: 700,
  },
);

/** 选择菜单项事件 */
const emit = defineEmits<{
  select: [key: string];
}>();

const { zIndex, onOpenChange } = usePopupZIndex();

const { isCompact } = useResponsiveLayout();

/** 紧凑视口下启用底部抽屉呈现 */
const sheetMode = computed(() => props.sheet && isCompact.value);

/** 抽屉模式下的受控开关，宽屏仍由 reka-ui 内部管理 */
const sheetOpen = ref(false);

const { sheetStyle, release, onTouchStart, onTouchMove, onTouchEnd, onTouchCancel } =
  useSheetDragClose({
    onClose: () => {
      // 先释放内联位移，让离开过渡从当前手指位置继续
      release();
      sheetOpen.value = false;
    },
  });

/**
 * 根组件的开关回调：宽屏只同步层级，抽屉模式同时驱动受控开关
 * @param open - 菜单目标开关状态
 */
const onRootOpen = (open: boolean): void => {
  onOpenChange(open);
  if (sheetMode.value) sheetOpen.value = open;
};

/** 抽屉模式打开时支持 Esc 收起，与弹层行为一致 */
const onSheetKeydown = (event: KeyboardEvent): void => {
  if (event.key === "Escape") sheetOpen.value = false;
};

watch(sheetOpen, (open) => {
  if (!open) activeSub.value = null;
  if (open) document.addEventListener("keydown", onSheetKeydown);
  else document.removeEventListener("keydown", onSheetKeydown);
});

// 窄屏长按菜单抽屉自绘于 Teleport，没有 reka 角色可被返回键选择器命中，打开期间自行注册
watchEffect((onCleanup) => {
  if (!sheetMode.value || !sheetOpen.value) return;
  onCleanup(registerAndroidDismiss(() => (sheetOpen.value = false)));
});

onBeforeUnmount(() => document.removeEventListener("keydown", onSheetKeydown));

/** 显示的项 */
const visibleItems = computed(() =>
  props.items
    .map((item) => {
      if (item.children) {
        return { ...item, children: item.children.filter((child) => child.show !== false) };
      }
      return item;
    })
    .filter((item) => item.show !== false && (item.children?.length ?? 1) > 0),
);

/** 选择菜单项 */
const handleSelect = (item: DropdownMenuItem): void => {
  if (item.disabled) return;
  emit("select", item.key);
};

/** 抽屉内当前打开的子菜单页，null 表示根视图 */
const activeSub = ref<DropdownMenuItem | null>(null);

/** 内容区域样式 */
const contentClass =
  "min-w-32 max-w-52 rounded-lg bg-surface-bright shadow-lg p-1 text-sm data-[state=open]:animate-popover-in data-[state=closed]:animate-popover-out";

/** 菜单项样式 */
const menuItemClass =
  "flex items-center gap-2 px-2 py-1.5 rounded-md text-on-surface outline-none select-none cursor-pointer data-[highlighted]:bg-on-surface/12 data-[disabled]:opacity-40 data-[disabled]:pointer-events-none";
</script>

<template>
  <ContextMenuRoot
    :press-open-delay="pressOpenDelay"
    :open="sheetMode ? sheetOpen : undefined"
    @update:open="onRootOpen"
  >
    <ContextMenuTrigger as="div" class="contents">
      <slot />
    </ContextMenuTrigger>

    <ContextMenuPortal>
      <ContextMenuContent
        v-if="!sheetMode"
        :align-offset="alignOffset"
        :avoid-collisions="true"
        :collision-padding="12"
        :style="{ zIndex }"
        :class="contentClass"
      >
        <slot name="header" />
        <SDivider v-if="$slots.header" class="mx-1.5 my-0.5" />
        <template v-for="(item, index) in visibleItems" :key="item.key">
          <SDivider v-if="item.separator && index > 0" class="mx-1.5 my-0.5" />
          <!-- 子菜单 -->
          <ContextMenuSub v-if="item.children">
            <ContextMenuSubTrigger :disabled="item.disabled" :class="menuItemClass">
              <component :is="item.icon" v-if="item.icon" class="size-3.5 opacity-60 shrink-0" />
              <span class="flex-1">{{ item.label }}</span>
              <IconLucideChevronRight class="size-3 opacity-40 shrink-0" />
            </ContextMenuSubTrigger>
            <ContextMenuPortal>
              <ContextMenuSubContent
                :side-offset="4"
                :avoid-collisions="true"
                :collision-padding="12"
                :style="{ zIndex }"
                :class="[contentClass, 'max-h-60 overflow-y-auto']"
              >
                <template v-for="(child, childIndex) in item.children" :key="child.key">
                  <SDivider v-if="child.separator && childIndex > 0" class="mx-1.5 my-0.5" />
                  <ContextMenuItem
                    v-else
                    :disabled="child.disabled"
                    :class="menuItemClass"
                    @select="handleSelect(child)"
                  >
                    <component
                      :is="child.icon"
                      v-if="child.icon"
                      class="size-3.5 opacity-60 shrink-0"
                    />
                    <span>{{ child.label }}</span>
                  </ContextMenuItem>
                </template>
              </ContextMenuSubContent>
            </ContextMenuPortal>
          </ContextMenuSub>
          <!-- 普通菜单项 -->
          <ContextMenuItem
            v-else
            :disabled="item.disabled"
            :class="menuItemClass"
            @select="handleSelect(item)"
          >
            <component :is="item.icon" v-if="item.icon" class="size-3.5 opacity-60 shrink-0" />
            <span>{{ item.label }}</span>
          </ContextMenuItem>
        </template>
      </ContextMenuContent>
    </ContextMenuPortal>

    <!-- 紧凑视口：底部抽屉菜单，与播放列表抽屉同一交互范式 -->
    <Teleport to="body">
      <Transition name="context-sheet" appear>
        <div
          v-if="sheetMode && sheetOpen"
          class="fixed inset-0 flex flex-col justify-end"
          :style="{ zIndex: Math.max(zIndex, 300) }"
        >
          <div
            class="absolute inset-0 bg-black/45"
            @click="sheetOpen = false"
            @touchstart="onTouchStart"
            @touchmove="onTouchMove"
            @touchend="onTouchEnd"
            @touchcancel="onTouchCancel"
          />
          <div
            data-context-sheet
            class="relative flex flex-col rounded-t-3xl border-t border-cover/15 bg-cover/10 backdrop-blur-2xl pb-[env(safe-area-inset-bottom)]"
            :style="sheetStyle"
            @touchstart="onTouchStart"
            @touchmove="onTouchMove"
            @touchend="onTouchEnd"
            @touchcancel="onTouchCancel"
          >
            <div class="shrink-0 flex justify-center pt-3 pb-2 touch-none">
              <span class="h-1 w-12 rounded-full bg-cover/35" />
            </div>
            <Transition name="context-view" mode="out-in">
              <div
                v-if="!activeSub"
                key="root"
                class="flex max-h-[60vh] flex-col overflow-y-auto pb-2 text-cover"
              >
                <!-- 根视图头部：当前歌曲封面与标题作者 -->
                <div v-if="sheetHeader" class="flex shrink-0 items-center gap-3 px-4 pb-2 pt-1">
                  <SImg
                    v-if="sheetHeader.cover"
                    :src="sheetHeader.cover"
                    class="size-11 shrink-0 rounded-lg"
                  />
                  <div class="min-w-0 flex-1">
                    <div v-if="sheetHeader.title" class="truncate text-sm font-medium">
                      {{ sheetHeader.title }}
                    </div>
                    <div v-if="sheetHeader.subtitle" class="mt-0.5 truncate text-xs text-cover/55">
                      {{ sheetHeader.subtitle }}
                    </div>
                  </div>
                </div>
                <button
                  v-for="item in visibleItems"
                  :key="item.key"
                  type="button"
                  :data-context-item="item.key"
                  class="flex items-center gap-3 px-6 py-3 text-sm outline-none select-none data-[disabled]:opacity-40"
                  :data-disabled="item.disabled || undefined"
                  :disabled="item.disabled"
                  @click="
                    item.children ? (activeSub = item) : handleSelect(item);
                    if (!item.children) sheetOpen = false;
                  "
                >
                  <component :is="item.icon" v-if="item.icon" class="size-5 shrink-0 opacity-70" />
                  <span class="flex-1 truncate text-left">{{ item.label }}</span>
                  <IconLucideChevronRight v-if="item.children" class="size-4 shrink-0 opacity-40" />
                </button>
              </div>
              <div
                v-else
                :key="activeSub.key"
                class="flex max-h-[60vh] flex-col overflow-y-auto pb-2 text-cover"
              >
                <!-- 子页头部：返回 + 当前歌曲封面与标题作者 -->
                <div class="flex items-center gap-3 px-4 pb-2 pt-1">
                  <button
                    type="button"
                    data-context-sub-back
                    class="grid size-9 shrink-0 place-items-center rounded-full text-cover/70 outline-none active:bg-cover/12"
                    aria-label="返回"
                    @click="activeSub = null"
                  >
                    <IconLucideChevronLeft class="size-5" />
                  </button>
                  <SImg
                    v-if="sheetHeader?.cover"
                    :src="sheetHeader.cover"
                    class="size-11 shrink-0 rounded-lg"
                  />
                  <div class="min-w-0 flex-1">
                    <div v-if="sheetHeader?.title" class="truncate text-sm font-medium">
                      {{ sheetHeader.title }}
                    </div>
                    <div v-if="sheetHeader?.subtitle" class="mt-0.5 truncate text-xs text-cover/55">
                      {{ sheetHeader.subtitle }}
                    </div>
                  </div>
                </div>
                <button
                  v-for="child in activeSub.children"
                  :key="child.key"
                  type="button"
                  :data-context-item="child.key"
                  class="flex items-center gap-3 px-6 py-3 text-sm outline-none select-none data-[disabled]:opacity-40"
                  :data-disabled="child.disabled || undefined"
                  :disabled="child.disabled"
                  @click="
                    handleSelect(child);
                    sheetOpen = false;
                  "
                >
                  <component
                    :is="child.icon"
                    v-if="child.icon"
                    class="size-5 shrink-0 opacity-70"
                  />
                  <span class="flex-1 truncate text-left">{{ child.label }}</span>
                </button>
              </div>
            </Transition>
          </div>
        </div>
      </Transition>
    </Teleport>
  </ContextMenuRoot>
</template>

<style scoped>
.context-sheet-enter-active,
.context-sheet-leave-active {
  transition: opacity 220ms ease-out;
}

.context-sheet-enter-active > div:last-child,
.context-sheet-leave-active > div:last-child {
  transition: transform 260ms cubic-bezier(0.32, 0.72, 0, 1);
}

.context-sheet-enter-from,
.context-sheet-leave-to {
  opacity: 0;
}

.context-sheet-leave-from > div:last-child {
  transform: translateY(var(--sheet-offset, 0px));
}

.context-sheet-enter-from > div:last-child,
.context-sheet-leave-to > div:last-child {
  transform: translateY(100%);
}
</style>
