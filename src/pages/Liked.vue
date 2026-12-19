<script setup lang="ts">
defineOptions({ name: "Liked" });

import type { Component } from "vue";
import type { PlaybackContext, Track } from "@shared/types/player";
import type { ContentScope } from "@/types/collection";
import type { DropdownMenuItem } from "@/components/ui/SDropdownMenu.vue";
import { can } from "@/platform/capabilities";
import { useLibraryStore } from "@/stores/library";
import { useUserStore } from "@/stores/user";
import { useStatusStore } from "@/stores/status";
import { useOnlineFeatures } from "@/composables/useOnlineFeatures";
import SongList from "@/components/list/SongList.vue";
import { useBatchToggle } from "@/composables/useBatchToggle";
import * as player from "@/core/player";
import IconLucideCloud from "~icons/lucide/cloud";
import IconLucideHardDrive from "~icons/lucide/hard-drive";
import IconLucideListChecks from "~icons/lucide/list-checks";
import IconLucideRefreshCw from "~icons/lucide/refresh-cw";

/** 来源切换项：文案只给读屏与悬浮提示，可见部分用图标，窄屏下不再挤压标题行 */
interface ScopeTab {
  /** 来源标识 */
  key: ContentScope;
  /** 读屏与提示文案 */
  label: string;
  /** 图标组件 */
  icon: Component;
}

const { t } = useI18n();
const router = useRouter();
const library = useLibraryStore();
const user = useUserStore();
const status = useStatusStore();
const { availability } = useOnlineFeatures();

/** 当前设备是否开启在线能力 */
const deviceSupportsOnline = can("onlinePlatform");
/** 在线喜欢由网易云接口承载；本地喜欢与平台、账号完全解耦 */
const liked = computed(() => availability.value.likedSongs);
const onlineAvailable = computed(() => deviceSupportsOnline && liked.value.state === "available");
const platformName = computed(() => t(`search.platformNames.${liked.value.selectedPlatform}`));
const unavailableTitle = computed(() =>
  liked.value.state === "loginRequired"
    ? t("online.pages.likedLoginTitle")
    : t("online.pages.likedUnavailableTitle", { platform: platformName.value }),
);
const unavailableHint = computed(() =>
  liked.value.state === "loginRequired"
    ? t("online.loginRequired.netease")
    : t("online.pages.unavailableHint"),
);

/** 在线 tab 仅在真实可用时展示；本地 tab 始终保留 */
const onlineTabAvailable = onlineAvailable;

/** 当前 tab */
const tab = computed({
  get: () => status.likedPageTab,
  set: (v: ContentScope) => (status.likedPageTab = v),
});

const tabs = computed<ScopeTab[]>(() => {
  const list: ScopeTab[] = [
    { key: "local", label: t("liked.tabs.local"), icon: markRaw(IconLucideHardDrive) },
    { key: "online", label: t("liked.tabs.online"), icon: markRaw(IconLucideCloud) },
  ];
  return onlineTabAvailable.value ? list : list.filter((item) => item.key !== "online");
});

/**
 * 切换来源
 * @param key - 目标来源
 */
const selectTab = (key: ContentScope): void => {
  tab.value = key;
};

/** 在线 tab 不可用时把持久化的在线 tab 回落到本地，覆盖登出与冷启动 */
watch(
  onlineTabAvailable,
  (available) => {
    if (!available && tab.value === "online") tab.value = "local";
  },
  { immediate: true },
);

const searchQuery = ref("");

/** 本地喜欢列表 */
const localTracks = computed<Track[]>(() => {
  const byId = new Map<string, Track>(library.tracks.map((track) => [track.id, track]));
  const list: Track[] = [];
  for (const id of library.likedOrderedIds) {
    const track = byId.get(id);
    if (track) list.push(track);
  }
  return list;
});

watch(
  () => [tab.value, onlineAvailable.value, user.likedPlaylistId, user.profile?.userId] as const,
  ([nextTab, available, plId]) => {
    if (nextTab !== "online" || !available || !plId) return;
    user.ensureLikedPlaylist();
  },
  { immediate: true },
);

/** 当前 tab 的曲目 */
const currentTracks = computed<Track[]>(() =>
  tab.value === "local" || !onlineAvailable.value ? localTracks.value : user.likedPlaylistTracks,
);

const playbackContext = computed<PlaybackContext | undefined>(() => {
  if (tab.value === "local" || !onlineAvailable.value) {
    return {
      originId: "liked",
      originType: "page",
      originName: t("liked.title"),
    };
  }
  if (!user.likedPlaylistId) return undefined;
  return {
    provider: "netease",
    originId: user.likedPlaylistId,
    originType: "playlist",
    originName: t("liked.title"),
  };
});

const handlePlayAll = (): void => {
  if (currentTracks.value.length === 0) return;
  player.playFrom(currentTracks.value, { context: playbackContext.value });
};

onMounted(() => {
  if (!library.initialized) library.load();
});

const songListRef = shallowRef<InstanceType<typeof SongList> | null>(null);

/** 更多菜单 */
const moreMenuItems = computed<DropdownMenuItem[]>(() => {
  const items: DropdownMenuItem[] = [];
  if (tab.value === "online" && onlineAvailable.value) {
    items.push({
      key: "refresh",
      label: t("common.refreshCache"),
      icon: markRaw(IconLucideRefreshCw),
    });
  }
  return items;
});

/** 顶栏批量管理按钮：进入 / 退出多选 */
const { batchActive, toggleBatch } = useBatchToggle(songListRef);

const handleMoreMenu = (key: string): void => {
  if (key === "refresh" && onlineAvailable.value) user.ensureLikedPlaylist(true);
};
</script>

<template>
  <div class="s-safe-page flex flex-col h-full">
    <!-- 顶栏 -->
    <div class="shrink-0 px-5 pb-2 lt-compact:px-4">
      <div class="flex items-center justify-between mt-2 mb-4">
        <div
          class="flex items-baseline gap-4 lt-compact:flex-col lt-compact:items-start lt-compact:gap-1"
        >
          <h1 class="text-3xl font-bold text-on-surface text-balance lt-compact:text-2xl">
            {{ t("liked.title") }}
          </h1>
          <span
            v-if="currentTracks.length > 0"
            class="text-sm text-on-surface-variant/50 flex items-center gap-1"
          >
            <IconLucideMusic class="size-3.5" />
            {{ t("common.totalSongs", { count: currentTracks.length }) }}
          </span>
        </div>
      </div>
      <div class="flex items-center justify-between gap-4">
        <div class="flex shrink-0 items-center gap-3">
          <SButton
            type="primary"
            variant="secondary"
            round
            :disabled="currentTracks.length === 0"
            @click="handlePlayAll"
          >
            <template #icon>
              <IconLucidePlay />
            </template>
            <span class="lt-compact:sr-only">{{ t("common.playAll") }}</span>
          </SButton>
          <SButton
            data-batch-toggle
            variant="secondary"
            circle
            :type="batchActive ? 'primary' : 'default'"
            :aria-pressed="batchActive"
            :disabled="
              tab === 'local' || !onlineAvailable
                ? localTracks.length === 0
                : !user.isLoggedIn || user.likedPlaylistTracks.length === 0
            "
            :title="batchActive ? t('songList.batch.exitSelection') : t('songList.batch.manage')"
            :aria-label="
              batchActive ? t('songList.batch.exitSelection') : t('songList.batch.manage')
            "
            @click="toggleBatch"
          >
            <template #icon>
              <IconLucideListChecks />
            </template>
          </SButton>
          <SDropdownMenu
            v-if="moreMenuItems.length > 0"
            :items="moreMenuItems"
            align="start"
            @select="handleMoreMenu"
          >
            <template #trigger>
              <SButton variant="secondary" circle>
                <template #icon>
                  <IconLucideEllipsis />
                </template>
              </SButton>
            </template>
          </SDropdownMenu>
        </div>
        <div class="flex min-w-0 flex-1 items-center justify-end gap-2">
          <SInput
            v-model="searchQuery"
            :placeholder="t('common.search')"
            clearable
            round
            class="w-0 min-w-0 flex-1 max-w-56"
            data-search-input
          >
            <template #prefix>
              <IconLucideSearch class="size-4 text-on-surface-variant/40 shrink-0" />
            </template>
          </SInput>
          <div
            v-if="onlineAvailable"
            role="group"
            :aria-label="`${t('liked.tabs.local')} / ${t('liked.tabs.online')}`"
            class="flex shrink-0 items-center rounded-full bg-on-surface/3 p-0.5"
          >
            <SButton
              v-for="item in tabs"
              :key="item.key"
              :data-liked-scope="item.key"
              :type="tab === item.key ? 'primary' : 'default'"
              :variant="tab === item.key ? 'tertiary' : 'ghost'"
              circle
              :size="36"
              :title="item.label"
              :aria-label="item.label"
              :aria-pressed="tab === item.key"
              :class="tab === item.key ? undefined : 'text-on-surface-variant/70'"
              @click="selectTab(item.key)"
            >
              <template #icon>
                <component :is="item.icon" />
              </template>
            </SButton>
          </div>
        </div>
      </div>
    </div>
    <!-- 在线喜欢缺失时保留本地喜欢，同时说明原因与恢复入口 -->
    <div
      v-if="!deviceSupportsOnline"
      class="mx-5 mb-2 shrink-0 rounded-lg border border-on-surface/10 px-3 py-2 text-xs text-on-surface-variant/70 lt-compact:mx-4"
    >
      {{ t("capability.onlineHint") }}
    </div>
    <div
      v-else-if="!onlineAvailable"
      class="mx-5 mb-2 flex shrink-0 items-center justify-between gap-3 rounded-lg border border-primary/15 bg-primary/5 px-3 py-2.5 lt-compact:mx-4 lt-compact:flex-col lt-compact:items-start"
    >
      <div class="min-w-0">
        <div class="text-sm font-medium text-on-surface">{{ unavailableTitle }}</div>
        <p class="mt-0.5 text-xs leading-5 text-on-surface-variant/70">{{ unavailableHint }}</p>
      </div>
      <div class="flex shrink-0 items-center gap-2">
        <SButton variant="secondary" size="small" @click="router.push('/search')">
          {{ t("online.actions.search") }}
        </SButton>
        <SButton variant="tertiary" size="small" @click="router.push('/settings')">
          {{ t("online.actions.settings") }}
        </SButton>
      </div>
    </div>
    <!-- 网易云兜底提供的在线喜欢明确标注实际来源 -->
    <div
      v-else-if="tab === 'online' && liked.fallback"
      class="mx-5 mb-2 shrink-0 rounded-lg border border-primary/15 bg-primary/5 px-3 py-2 text-xs text-on-surface-variant/80 lt-compact:mx-4"
    >
      {{
        t("online.fallbackNote", {
          platform: platformName,
          feature: t("online.features.likedSongs"),
        })
      }}
    </div>
    <!-- 列表 -->
    <Transition name="fade" mode="out-in" :duration="150">
      <!-- 本地 tab -->
      <div
        v-if="(tab === 'local' || !onlineAvailable) && localTracks.length > 0"
        key="local-list"
        class="flex-1 min-h-0"
      >
        <SongList
          ref="songListRef"
          :items="localTracks"
          :search-query="searchQuery"
          :show-size="false"
          source="local"
          sort-key="liked.local"
          enable-sort
        />
      </div>
      <div
        v-else-if="tab === 'local' || !onlineAvailable"
        key="local-empty"
        class="flex-1 flex items-center justify-center"
      >
        <div class="text-center text-on-surface-variant/50">
          <IconMaterialSymbolsFavoriteOutlineRounded class="size-12 mx-auto mb-3 opacity-30" />
          <div class="text-sm">{{ t("liked.empty.local") }}</div>
        </div>
      </div>
      <!-- 在线 tab -->
      <div
        v-else-if="tab === 'online' && onlineAvailable && user.likedPlaylistTracks.length > 0"
        key="online-list"
        class="flex-1 min-h-0"
      >
        <SongList
          ref="songListRef"
          :items="user.likedPlaylistTracks"
          :search-query="searchQuery"
          source="netease"
          :collection-id="user.likedPlaylistId ?? undefined"
          :playback-context="playbackContext"
          collection-type="playlist"
          sort-key="liked.online"
          enable-sort
        />
      </div>
      <div
        v-else-if="tab === 'online' && onlineAvailable && user.likedPlaylistLoading"
        key="online-loading"
        class="flex-1 flex items-center justify-center"
      >
        <div class="text-center text-on-surface-variant/60">
          <SLoading class="text-4xl text-primary/70 mb-4 mx-auto block" />
          <div class="text-sm">{{ t("common.loading") }}</div>
        </div>
      </div>
      <div v-else key="online-empty" class="flex-1 flex items-center justify-center">
        <div class="text-center text-on-surface-variant/50">
          <IconMaterialSymbolsFavoriteOutlineRounded class="size-12 mx-auto mb-3 opacity-30" />
          <div class="text-sm">{{ t("liked.empty.online") }}</div>
        </div>
      </div>
    </Transition>
  </div>
</template>
