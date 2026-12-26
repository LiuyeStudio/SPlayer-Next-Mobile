<script setup lang="ts">
defineOptions({ name: "PlaylistList" });

import type { CoverItem } from "@/types/artist";
import type { ContentScope } from "@/types/collection";
import { usePlaylistStore } from "@/stores/playlist";
import { useCollectionScope } from "@/composables/useCollectionScope";
import AccountFavoritesList from "@/components/list/AccountFavoritesList.vue";
import CoverList from "@/components/list/CoverList.vue";
import IconLucideListMusic from "~icons/lucide/list-music";

const { t } = useI18n();
const router = useRouter();
const playlistStore = usePlaylistStore();
const { playlists, initialized } = storeToRefs(playlistStore);

const createDialogOpen = ref(false);
const createMode = ref<ContentScope>("local");
const { scope } = useCollectionScope("playlist");

/** 歌单封面卡片，副标题携带歌曲数量 */
const items = computed<CoverItem[]>(() =>
  playlists.value.map((pl) => ({
    id: pl.id,
    title: pl.title,
    cover: pl.cover ?? "",
    subtitle: t("common.totalSongs", { count: pl.trackCount }),
    trackCount: pl.trackCount,
  })),
);

/**
 * 打开歌单详情页
 * @param item - 被点击的封面卡片
 */
const handleClick = (item: CoverItem): void => {
  router.push(`/collection/local/playlist/${encodeURIComponent(item.id)}`);
};

onMounted(() => {
  if (!initialized.value) playlistStore.load();
});
</script>

<template>
  <div class="s-safe-page flex flex-col h-full">
    <div class="shrink-0 px-5 pb-2 lt-compact:px-4">
      <div class="flex items-center justify-between gap-4 mt-2 mb-4 lt-compact:gap-2">
        <div
          class="flex items-baseline gap-4 lt-compact:flex-col lt-compact:items-start lt-compact:gap-1"
        >
          <h1 class="text-3xl font-bold text-on-surface text-balance lt-compact:text-2xl">
            {{ t("playlistList.label") }}
          </h1>
          <span
            v-if="scope === 'local' && items.length > 0"
            class="flex items-center gap-1 text-sm text-on-surface-variant/50"
          >
            <IconLucideListMusic class="size-3.5 shrink-0" />
            {{ t("common.totalPlaylists", { count: items.length }) }}
          </span>
        </div>
        <div class="flex items-center gap-2">
          <CollectionScopeSwitch section="playlist" />
          <SButton variant="secondary" circle @click="createDialogOpen = true">
            <template #icon><IconLucidePlus /></template>
          </SButton>
        </div>
      </div>
    </div>
    <div class="flex-1 min-h-0">
      <!-- 云端侧展示当前登录账号收藏的歌单 -->
      <AccountFavoritesList v-if="scope === 'cloud'" tab="playlist" />
      <template v-else>
        <CoverList
          v-if="items.length > 0"
          :items="items"
          type="default"
          :min-size="140"
          :padding-x="20"
          :padding-bottom="24"
          @click="handleClick"
        />
        <div v-else class="h-full flex items-center justify-center">
          <div class="text-center text-on-surface-variant/50">
            <IconLucideListMusic class="size-12 mx-auto mb-3 opacity-30" />
            <div class="text-sm mb-1">{{ t("playlistList.empty") }}</div>
            <div class="text-xs mb-4 opacity-70">{{ t("playlistList.emptyHint") }}</div>
            <SButton type="primary" variant="secondary" @click="createDialogOpen = true">
              <template #icon><IconLucidePlus /></template>
              {{ t("playlistList.create") }}
            </SButton>
          </div>
        </div>
      </template>
    </div>
    <!-- 新建歌单 -->
    <PlaylistCreateDialog
      v-model:open="createDialogOpen"
      :mode="createMode"
      @created="
        (playlistId, scope) =>
          router.push(
            `/collection/${scope === 'local' ? 'local' : 'netease'}/playlist/${playlistId}`,
          )
      "
    />
  </div>
</template>
