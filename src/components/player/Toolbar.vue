<script setup lang="ts">
import type { DropdownMenuItem } from "@/components/ui/SDropdownMenu.vue";
import { useStatusStore } from "@/stores/status";
import { useSettingsStore } from "@/stores/settings";
import { useSheetDragClose } from "@/composables/useSheetDragClose";
import { registerAndroidDismiss } from "@/composables/useAndroidDismissStack";
import * as player from "@/core/player";
import { can } from "@/platform/capabilities";
import { VOLUME_STEP, volumeGainToPosition, volumePositionToGain } from "@/utils/volume";
import IconLucideSliders from "~icons/lucide/sliders-horizontal";
import IconLucideGauge from "~icons/lucide/gauge";
import IconLucideMoreVertical from "~icons/lucide/more-vertical";
import IconLucideClock from "~icons/lucide/clock";
import IconLucideRepeat2 from "~icons/lucide/repeat-2";
import IconLucideRadio from "~icons/lucide/radio";
import IconLucideAudioWaveform from "~icons/lucide/audio-waveform";

const props = withDefaults(
  defineProps<{
    /** 是否使用封面主题 */
    cover?: boolean;
    /** 紧凑模式：只保留图标并压缩尺寸，供移动端控制条使用 */
    compact?: boolean;
    /** 按钮尺寸（px），缺省时紧凑模式 32、其余走预设 */
    size?: number;
    /** 是否渲染播放列表入口，移动端把队列按钮放到控制行 */
    showQueue?: boolean;
    /** 是否由工具栏渲染 FM 模式入口，移动端统一收纳时设为 false */
    showFmButton?: boolean;
    /** 追加在「更多」菜单末尾的入口 */
    extraItems?: DropdownMenuItem[];
    /** 是否把按钮摊平到调用方容器：根元素用 display:contents，按钮直接成为调用方 flex 的子项 */
    spread?: boolean;
  }>(),
  {
    cover: false,
    compact: false,
    showQueue: true,
    showFmButton: true,
    extraItems: () => [],
    spread: false,
  },
);

const emit = defineEmits<{
  /** 「更多」菜单里追加项被选中 */
  (event: "extra-select", key: string): void;
}>();

/** 按钮尺寸：显式像素优先，紧凑模式固定 32px，其余走预设 */
const buttonSize = computed<number | "large">(() => props.size ?? (props.compact ? 32 : "large"));

const { t } = useI18n();
const status = useStatusStore();
const settings = useSettingsStore();
const { isDesktopLyricOpen } = storeToRefs(settings);

const buttonType = computed<"default" | "cover">(() => (props.cover ? "cover" : "default"));
const mutedClass = computed(() => (props.cover ? "text-cover/50" : "text-on-surface-variant"));

const lyricButtonType = computed(() =>
  isDesktopLyricOpen.value ? (props.cover ? "cover" : "primary") : buttonType.value,
);

const volumePosition = computed(() => volumeGainToPosition(status.volume));
const volumePercent = computed(() => Math.round(volumePosition.value * 100));

/** 静音前的音量，用于解除静音时恢复 */
const lastVolume = ref(status.volume || 0.7);

const onVolumeWheel = (e: WheelEvent): void => {
  const delta = e.deltaY < 0 ? VOLUME_STEP : -VOLUME_STEP;
  player.setVolume(volumePositionToGain(volumePosition.value + delta));
};

const toggleMute = (): void => {
  if (status.volume > 0) {
    lastVolume.value = status.volume;
    player.setVolume(0);
  } else {
    player.setVolume(lastVolume.value || 0.7);
  }
};

const toggleDesktopLyric = (): void => {
  window.api.window.toggleDesktopLyric().catch(() => {});
};

const equalizerOpen = ref(false);
const speedOpen = ref(false);
const autoCloseOpen = ref(false);
const abLoopOpen = ref(false);
const fmModeOpen = ref(false);

/** 移动端「更多」底部弹层的开关，宽屏仍走下拉菜单 */
const moreSheetOpen = ref(false);

const {
  sheetStyle: moreSheetStyle,
  release: releaseMoreSheet,
  onTouchStart,
  onTouchMove,
  onTouchEnd,
  onTouchCancel,
} = useSheetDragClose({
  onClose: () => {
    // 先释放内联位移，让离开过渡从当前手指位置继续
    releaseMoreSheet();
    moreSheetOpen.value = false;
  },
});

// 「更多」底部弹层自绘于 Teleport，打开期间注册到返回键浮层栈
watchEffect((onCleanup) => {
  if (!moreSheetOpen.value) return;
  onCleanup(registerAndroidDismiss(() => (moreSheetOpen.value = false)));
});

/**
 * 从移动端弹层执行菜单项并关闭弹层
 * @param key - 菜单回传键
 */
const onMoreSheetSelect = (key: string): void => {
  moreSheetOpen.value = false;
  onMoreMenuSelect(key);
};

/** 「更多」菜单：内置入口在前，调用方追加的入口在后 */
const moreMenuItems = computed<DropdownMenuItem[]>(() => [
  { key: "audioInfo", label: t("quality.outputInfo"), icon: IconLucideAudioWaveform },
  { key: "equalizer", label: t("equalizer.title"), icon: IconLucideSliders },
  { key: "speed", label: t("speed.title"), icon: IconLucideGauge },
  { key: "abLoop", label: t("abLoop.title"), icon: IconLucideRepeat2 },
  { key: "autoClose", label: t("autoClose.title"), icon: IconLucideClock },
  ...props.extraItems,
]);

/** 处理「更多」菜单选择，追加项的 key 交给调用方 */
const onMoreMenuSelect = (key: string): void => {
  if (key === "audioInfo") status.audioInfoOpen = true;
  else if (key === "equalizer") equalizerOpen.value = true;
  else if (key === "speed") speedOpen.value = true;
  else if (key === "abLoop") abLoopOpen.value = true;
  else if (key === "autoClose") autoCloseOpen.value = true;
  else emit("extra-select", key);
};
</script>

<template>
  <!-- spread 时根元素不生成盒子，按钮交给调用方的 space-between 统一均分 -->
  <div :class="spread ? 'contents' : ['flex items-center', compact ? 'gap-0.5' : 'gap-1']">
    <!-- 在线音质 -->
    <div v-if="!compact && settings.appearance.showQualitySwitch" class="contents lt-md:hidden">
      <QualityControl :cover="cover" />
    </div>
    <div v-if="!compact" class="contents lt-xs:hidden">
      <SPopover trigger="hover" side="top" :cover="cover" content-class="px-3 pb-2 pt-3">
        <template #trigger>
          <SButton
            :type="buttonType"
            variant="ghost"
            circle
            size="large"
            :class="mutedClass"
            @click="toggleMute"
            @wheel.prevent="onVolumeWheel"
          >
            <template #icon>
              <IconLucideVolumeX v-if="volumePercent === 0" />
              <IconLucideVolume1 v-else-if="volumePercent < 50" />
              <IconLucideVolume2 v-else />
            </template>
          </SButton>
        </template>
        <div class="flex flex-col items-center w-7" @wheel.prevent="onVolumeWheel">
          <div class="h-30">
            <SSlider
              :model-value="volumePosition"
              :min="0"
              :max="1"
              :step="0.01"
              :thumb-size="15"
              :track-height="5"
              :cover="cover"
              vertical
              @change="player.setVolume(volumePositionToGain($event))"
            />
          </div>
          <span class="text-xs tabular-nums mt-2">{{ volumePercent }}%</span>
        </div>
      </SPopover>
    </div>
    <!-- 紧凑模式下桌面歌词开关交由移动端控制条左侧渲染 -->
    <SButton
      v-if="!compact && can('desktopLyric')"
      :type="lyricButtonType"
      :variant="isDesktopLyricOpen ? 'tertiary' : 'ghost'"
      circle
      :size="buttonSize"
      :class="isDesktopLyricOpen ? undefined : mutedClass"
      @click="toggleDesktopLyric"
    >
      <template #icon><IconLucideCaptions /></template>
    </SButton>
    <!-- 私人 FM 模式调整 -->
    <SButton
      v-if="showFmButton && status.fmMode"
      :type="buttonType"
      :variant="fmModeOpen ? 'tertiary' : 'ghost'"
      circle
      :size="buttonSize"
      :class="fmModeOpen ? undefined : mutedClass"
      :title="t('player.fm.modeTooltip')"
      @click="fmModeOpen = true"
    >
      <template #icon><IconLucideRadio /></template>
    </SButton>
    <!-- 播放列表入口，移动端控制行已单独渲染队列按钮 -->
    <SButton
      v-else-if="cover && showQueue"
      :type="buttonType"
      :variant="status.fullQueueOpen ? 'tertiary' : 'ghost'"
      circle
      :size="buttonSize"
      :class="status.fullQueueOpen ? undefined : mutedClass"
      @click="status.fullQueueOpen = !status.fullQueueOpen"
    >
      <template #icon><IconLucideListMusic /></template>
    </SButton>
    <!-- 常规播放列表气泡，内容与全屏播放页的队列列表共用同一个组件 -->
    <div v-else-if="showQueue" class="contents lt-xs:hidden">
      <SPopover
        v-model:open="status.outerQueueOpen"
        trigger="click"
        side="top"
        :side-offset="12"
        cover
        content-class="!p-0 w-[min(22rem,calc(100vw-2rem))] h-[min(60vh,520px)] overflow-hidden"
      >
        <template #trigger>
          <SButton
            :type="status.outerQueueOpen ? 'primary' : buttonType"
            :variant="status.outerQueueOpen ? 'tertiary' : 'ghost'"
            circle
            size="large"
            :class="status.outerQueueOpen ? undefined : mutedClass"
          >
            <template #icon><IconLucideListMusic /></template>
          </SButton>
        </template>
        <QueueList compact @close="status.outerQueueOpen = false" />
      </SPopover>
    </div>
    <!-- 移动端把「更多」改为底部弹层，与播放列表抽屉保持同一交互范式 -->
    <SButton
      v-if="compact"
      data-toolbar-more
      :type="moreSheetOpen ? 'cover' : buttonType"
      :variant="moreSheetOpen ? 'tertiary' : 'ghost'"
      circle
      :size="buttonSize"
      :class="moreSheetOpen ? undefined : mutedClass"
      :title="t('common.more')"
      :aria-label="t('common.more')"
      @click="moreSheetOpen = true"
    >
      <template #icon><IconLucideMoreVertical /></template>
    </SButton>
    <SDropdownMenu
      v-else
      :items="moreMenuItems"
      side="top"
      align="end"
      :cover="cover"
      @select="onMoreMenuSelect"
    >
      <template #trigger>
        <SButton
          data-toolbar-more
          :type="buttonType"
          variant="ghost"
          circle
          :size="buttonSize"
          :class="mutedClass"
          :title="t('common.more')"
          :aria-label="t('common.more')"
        >
          <template #icon><IconLucideMoreVertical /></template>
        </SButton>
      </template>
    </SDropdownMenu>
    <Teleport to="body">
      <Transition name="toolbar-sheet" appear>
        <div v-if="moreSheetOpen" class="fixed inset-0 z-300 flex flex-col justify-end">
          <div
            class="absolute inset-0 bg-black/45"
            @click="moreSheetOpen = false"
            @touchstart="onTouchStart"
            @touchmove="onTouchMove"
            @touchend="onTouchEnd"
            @touchcancel="onTouchCancel"
          />
          <div
            class="relative flex flex-col rounded-t-3xl border-t border-cover/15 bg-cover/10 backdrop-blur-2xl pb-[env(safe-area-inset-bottom)]"
            :style="moreSheetStyle"
            @touchstart="onTouchStart"
            @touchmove="onTouchMove"
            @touchend="onTouchEnd"
            @touchcancel="onTouchCancel"
          >
            <div class="shrink-0 flex justify-center pt-3 pb-2 touch-none">
              <span class="h-1 w-12 rounded-full bg-cover/35" />
            </div>
            <div class="flex flex-col pb-2 text-cover">
              <button
                v-for="item in moreMenuItems"
                :key="item.key"
                type="button"
                :data-menu-item="item.key"
                class="flex items-center gap-3 px-6 py-3 text-sm outline-none select-none data-[disabled]:opacity-40"
                :data-disabled="item.disabled || undefined"
                :disabled="item.disabled"
                @click="onMoreSheetSelect(item.key)"
              >
                <component :is="item.icon" v-if="item.icon" class="size-5 shrink-0 opacity-70" />
                <span class="flex-1 truncate text-left">{{ item.label }}</span>
              </button>
            </div>
          </div>
        </div>
      </Transition>
    </Teleport>
    <EqualizerDialog v-model:open="equalizerOpen" />
    <SpeedDialog v-model:open="speedOpen" />
    <AbLoopDialog v-model:open="abLoopOpen" />
    <AutoCloseDialog v-model:open="autoCloseOpen" />
    <FmModeDialog v-if="showFmButton" v-model:open="fmModeOpen" />
  </div>
</template>

<style scoped>
.toolbar-sheet-enter-active,
.toolbar-sheet-leave-active {
  transition: opacity 220ms ease-out;
}

.toolbar-sheet-enter-active > div:last-child,
.toolbar-sheet-leave-active > div:last-child {
  transition: transform 260ms cubic-bezier(0.32, 0.72, 0, 1);
}

.toolbar-sheet-enter-from,
.toolbar-sheet-leave-to {
  opacity: 0;
}

.toolbar-sheet-leave-from > div:last-child {
  transform: translateY(var(--sheet-offset, 0px));
}

.toolbar-sheet-enter-from > div:last-child,
.toolbar-sheet-leave-to > div:last-child {
  transform: translateY(100%);
}
</style>
