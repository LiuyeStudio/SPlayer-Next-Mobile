<script setup lang="ts">
import { useStatusStore } from "@/stores/status";
import { setPlayerExpanded } from "@/services/playerTransition";
import { useGlobalPlayback, getPlaybackReasonText } from "@/composables/useGlobalPlayback";
import { formatArtists, resolveTrackCover } from "@shared/utils/track";
import QueuePanel from "@/components/player/FullPlayer/shared/QueuePanel.vue";

const status = useStatusStore();
const { t } = useI18n();
const { view, togglePlay, toggleFavorite, downloadCurrent, toggleLyric } = useGlobalPlayback();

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

/** 收藏按钮的悬浮与无障碍说明 */
const favoriteTitle = computed(() => {
  const control = view.value.favorite;
  if (control.disabled)
    return getPlaybackReasonText(control.reason, "favorite") || "当前歌曲暂不可收藏";
  return control.active ? "取消收藏" : "收藏";
});
const favoriteLabel = computed(() =>
  view.value.favorite.disabled ? `收藏：${favoriteTitle.value}` : favoriteTitle.value,
);

/** 下载按钮同时说明已下载与处理中的禁用状态 */
const downloadTitle = computed(() => {
  const control = view.value.download;
  if (control.reason)
    return getPlaybackReasonText(control.reason, "download") || "当前歌曲暂不可下载";
  if (control.active) return "当前歌曲已下载";
  if (control.loading) return "当前歌曲正在下载中";
  return "下载当前歌曲";
});
const downloadLabel = computed(() =>
  view.value.download.disabled ? `下载：${downloadTitle.value}` : downloadTitle.value,
);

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

/** 质量芯片可用时展示音质名，禁用时说明原因但继续显示占位值 */
const qualityTitle = computed(() => {
  const control = view.value.quality;
  if (control.disabled) return getPlaybackReasonText(control.reason, "quality") || control.value;
  return `音质：${control.value}`;
});
const qualityLabel = computed(() =>
  view.value.quality.disabled ? `音质：${qualityTitle.value}` : qualityTitle.value,
);

/** 展开全屏播放页，复用封面共享元素过渡 */
const expand = (): void => setPlayerExpanded(true);

/** 开关播放队列面板，面板与全屏播放页共用同一个组件 */
const toggleQueue = (): void => {
  status.outerQueueOpen = !status.outerQueueOpen;
};

/** 关闭播放队列面板 */
const closeQueue = (): void => {
  status.outerQueueOpen = false;
};
</script>

<template>
  <!-- 64px 内排成两行：上行曲名与主操作，下行歌手与紧凑状态操作，进度线不占布局高度 -->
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
            <!-- 队列：与全屏播放页渲染同一个队列面板，外观完全一致 -->
            <SButton
              type="primary"
              variant="ghost"
              circle
              :size="36"
              :title="t('playlist.title')"
              :aria-label="t('playlist.title')"
              :aria-expanded="status.outerQueueOpen ? 'true' : 'false'"
              :class="status.outerQueueOpen ? undefined : 'text-on-surface-variant'"
              data-player-bar-queue
              @click="toggleQueue"
            >
              <template #icon><IconLucideListMusic /></template>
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
          <!-- 收藏、下载、歌词、音质均始终渲染，缺失或不支持时保留禁用态与原因 -->
          <div class="flex shrink-0 items-center gap-0.5" data-player-bar-actions>
            <SButton
              :type="view.favorite.active ? 'error' : 'default'"
              variant="ghost"
              circle
              :size="28"
              :disabled="view.favorite.disabled"
              :title="favoriteTitle"
              :aria-label="favoriteLabel"
              :aria-pressed="view.favorite.active ? 'true' : 'false'"
              data-player-bar-favorite
              @click="toggleFavorite"
            >
              <template #icon>
                <IconLucideHeart :class="view.favorite.active ? 'fill-current' : undefined" />
              </template>
            </SButton>
            <SButton
              :type="view.download.active ? 'success' : 'primary'"
              variant="ghost"
              circle
              :size="28"
              :disabled="view.download.disabled"
              :loading="view.download.loading"
              :title="downloadTitle"
              :aria-label="downloadLabel"
              :aria-busy="view.download.loading ? 'true' : 'false'"
              data-player-bar-download
              @click="downloadCurrent"
            >
              <template #icon>
                <IconLucideCircleCheck v-if="view.download.active" />
                <IconLucideDownload v-else />
              </template>
            </SButton>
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
            <span
              role="status"
              class="max-w-16 truncate rounded px-1.5 py-1 text-[10px] font-medium leading-none"
              :class="
                view.quality.disabled
                  ? 'bg-on-surface/6 text-on-surface-variant'
                  : 'bg-primary/12 text-primary'
              "
              :title="qualityTitle"
              :aria-label="qualityLabel"
              :aria-disabled="view.quality.disabled ? 'true' : undefined"
              data-player-bar-quality
            >
              {{ view.quality.value }}
            </span>
          </div>
        </div>
      </div>
    </div>
  </div>
  <!-- 队列面板：窄屏为底部抽屉，宽屏为行内列，与全屏播放页共用 -->
  <QueuePanel v-if="status.outerQueueOpen" @close="closeQueue" />
</template>
