<script setup lang="ts">
import { useStatusStore } from "@/stores/status";
import { setPlayerExpanded } from "@/services/playerTransition";
import { useGlobalPlayback, getPlaybackReasonText } from "@/composables/useGlobalPlayback";
import { formatArtists, resolveTrackCover } from "@shared/utils/track";
import QueuePanel from "@/components/player/FullPlayer/shared/QueuePanel.vue";

const status = useStatusStore();
const { t } = useI18n();
const { view, togglePlay, toggleLyric } = useGlobalPlayback();

/** 底栏当前曲只取统一投影，切歌与加载补齐后自动重算 */
const displayTrack = computed(() => view.value.track);

/** 底栏只有 40px 见方，只取 300px 缩略图，不为这么小的尺寸解码大图 */
const cover = computed(() => resolveTrackCover(displayTrack.value));

/** 歌手合并成一行纯文本，歌手跳转统一放在全屏播放页 */
const artists = computed(() => formatArtists(displayTrack.value?.artists));

/** 当前曲名，缺失时保留可见占位 */
const titleText = computed(() =>
  displayTrack.value ? displayTrack.value.title?.trim() || "未知歌曲" : "暂无可播放歌曲",
);

/** 歌手或未知歌手占位，无曲目时说明当前没有可播放歌曲 */
const artistText = computed(() =>
  displayTrack.value ? artists.value || t("playlist.unknownArtist") : "暂无可播放歌曲",
);

/** 播放按钮在禁用时只说明原因，可用时说明将执行的动作 */
const playTitle = computed(() => {
  const control = view.value.playToggle;
  if (control.disabled)
    return getPlaybackReasonText(control.reason, "play") || "正在加载中，请稍候";
  return control.playing ? "暂停" : "播放";
});

/** 歌词按钮的激活态与全屏 status.showLyric 同步 */
const lyricTitle = computed(() => {
  const control = view.value.lyric;
  if (control.disabled)
    return getPlaybackReasonText(control.reason, "lyric") || "当前暂不可切换歌词";
  return control.active ? "隐藏全屏歌词" : "显示全屏歌词";
});
const lyricLabel = computed(() =>
  view.value.lyric.disabled ? `歌词：${lyricTitle.value}` : lyricTitle.value,
);

/** 展开全屏播放页，复用封面共享元素过渡 */
const expand = (): void => setPlayerExpanded(true);

/** 关闭由既有播放列表快捷键唤起的队列面板 */
const closeQueue = (): void => {
  status.outerQueueOpen = false;
};
</script>

<template>
  <!-- 主页底栏只保留曲目信息、播放、歌词与进度 -->
  <div class="relative flex h-full min-h-16 w-full flex-col">
    <!-- 进度：只读细线，不可拖拽、无时间文字与提示，固定在播放条上方 -->
    <div
      aria-hidden="true"
      class="pointer-events-none absolute inset-x-0 top-0 z-10 h-[3px] w-full bg-on-surface/15"
      data-player-bar-progress
    >
      <div class="h-full bg-primary" :style="{ width: `${view.progress.percent ?? 0}%` }" />
    </div>
    <div class="flex min-h-0 flex-1 items-center gap-2 px-3">
      <!-- 封面：data-player-cover 供展开全屏时匹配共享元素 -->
      <button
        type="button"
        class="size-10 shrink-0 overflow-hidden rounded-lg"
        data-player-cover="bar"
        :aria-label="displayTrack ? `展开播放页：${titleText}` : titleText"
        @click="expand"
      >
        <SImg :src="cover" class="size-full" />
      </button>
      <div class="flex min-w-0 flex-1 flex-col">
        <div class="flex h-9 min-w-0 items-center gap-1">
          <!-- 曲名：整行点击展开 -->
          <button
            type="button"
            class="min-w-0 flex-1 truncate text-left text-sm font-medium leading-tight"
            :title="displayTrack?.title || titleText"
            @click="expand"
          >
            {{ titleText }}
          </button>
          <div class="flex shrink-0 items-center gap-1">
            <!-- 唯一主操作：播放 / 暂停，状态与加载锁定只由全局投影决定 -->
            <SButton
              type="primary"
              variant="secondary"
              circle
              ripple
              :size="36"
              :loading="view.playToggle.loading"
              :disabled="view.playToggle.disabled"
              :title="playTitle"
              :aria-label="playTitle"
              :aria-pressed="view.playToggle.playing ? 'true' : 'false'"
              data-player-bar-toggle
              @click="togglePlay"
            >
              <template #icon>
                <SIconSwap :active="view.isPlaying">
                  <template #on><IconLucidePause /></template>
                  <template #off><IconLucidePlay /></template>
                </SIconSwap>
              </template>
            </SButton>
          </div>
        </div>
        <div class="flex h-7 min-w-0 items-center gap-1">
          <!-- 歌手：保持可点击展开，紧凑行把剩余宽度留给状态说明 -->
          <button
            type="button"
            class="min-w-0 flex-1 truncate text-left text-xs leading-tight text-on-surface-variant"
            :title="artistText"
            @click="expand"
          >
            {{ artistText }}
          </button>
          <!-- 主页底栏不展示收藏、下载、队列与音质入口 -->
          <div class="flex shrink-0 items-center gap-0.5" data-player-bar-actions>
            <SButton
              :type="view.lyric.active ? 'primary' : 'default'"
              variant="ghost"
              circle
              :size="28"
              :disabled="view.lyric.disabled"
              :loading="view.lyric.loading"
              :title="lyricTitle"
              :aria-label="lyricLabel"
              :aria-pressed="view.lyric.active ? 'true' : 'false'"
              data-player-bar-lyric
              @click="toggleLyric"
            >
              <template #icon><IconLucideTextQuote /></template>
            </SButton>
          </div>
        </div>
      </div>
    </div>
  </div>
  <!-- 底栏不再提供队列入口，但保留快捷键唤起后的面板与关闭能力 -->
  <QueuePanel v-if="status.outerQueueOpen" @close="closeQueue" />
</template>
