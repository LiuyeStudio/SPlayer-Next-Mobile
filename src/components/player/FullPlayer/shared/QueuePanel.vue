<script setup lang="ts">
import QueueList from "@/components/player/shared/QueueList.vue";
import { useResponsiveLayout } from "@/composables/useResponsiveLayout";
import { useSheetDragClose } from "@/composables/useSheetDragClose";
import { registerAndroidDismiss } from "@/composables/useAndroidDismissStack";

const emit = defineEmits<{ close: [] }>();

const { isCompact } = useResponsiveLayout();

const { sheetStyle, release, onTouchStart, onTouchMove, onTouchEnd, onTouchCancel } =
  useSheetDragClose({
    onClose: () => {
      // 先释放内联位移，让离开过渡从当前手指位置继续
      release();
      emit("close");
    },
  });

// 窄屏底部抽屉自绘于 Teleport，注册到返回键浮层栈，按回退键时先收起而不是退出
watchEffect((onCleanup) => {
  if (!isCompact.value) return;
  onCleanup(registerAndroidDismiss(() => emit("close")));
});
</script>

<template>
  <Teleport to="body" :disabled="!isCompact">
    <Transition :name="isCompact ? 'queue-sheet' : 'queue-fade'" appear>
      <!-- 窄屏：底部抽屉，整个面板均支持下拉关闭 -->
      <div v-if="isCompact" class="fixed inset-0 z-300 flex flex-col justify-end">
        <div
          class="absolute inset-0 bg-black/45"
          @click="emit('close')"
          @touchstart="onTouchStart"
          @touchmove="onTouchMove"
          @touchend="onTouchEnd"
          @touchcancel="onTouchCancel"
        />
        <div
          class="relative flex flex-col h-[72vh] rounded-t-3xl border-t border-cover/15 bg-cover/10 backdrop-blur-2xl pb-[env(safe-area-inset-bottom)]"
          :style="sheetStyle"
          @touchstart="onTouchStart"
          @touchmove="onTouchMove"
          @touchend="onTouchEnd"
          @touchcancel="onTouchCancel"
        >
          <div class="shrink-0 flex justify-center pt-3 pb-2 touch-none">
            <span class="h-1 w-12 rounded-full bg-cover/35" />
          </div>
          <QueueList compact class="min-h-0 px-4" @close="emit('close')" />
        </div>
      </div>
      <!-- 宽屏：行内列布局 -->
      <div v-else class="flex flex-col h-full text-cover">
        <QueueList @close="emit('close')" />
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.queue-sheet-enter-active,
.queue-sheet-leave-active {
  transition: opacity 220ms ease-out;
}

.queue-sheet-enter-active > div:last-child,
.queue-sheet-leave-active > div:last-child {
  transition: transform 260ms cubic-bezier(0.32, 0.72, 0, 1);
}

.queue-sheet-enter-from,
.queue-sheet-leave-to {
  opacity: 0;
}

.queue-sheet-leave-from > div:last-child {
  transform: translateY(var(--sheet-offset, 0px));
}

.queue-sheet-enter-from > div:last-child,
.queue-sheet-leave-to > div:last-child {
  transform: translateY(100%);
}

.queue-fade-enter-active,
.queue-fade-leave-active {
  transition: opacity 200ms ease-out;
}

.queue-fade-enter-from,
.queue-fade-leave-to {
  opacity: 0;
}
</style>
