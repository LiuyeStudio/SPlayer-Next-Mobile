<script setup lang="ts">
defineOptions({ name: "Favorites" });

import type { FavoritesTab } from "@/types/collection";
import AccountFavoritesList from "@/components/list/AccountFavoritesList.vue";

const { t } = useI18n();
const route = useRoute();
const router = useRouter();

const TAB_KEYS: readonly FavoritesTab[] = ["playlist", "album", "artist"];

/** 当前 tab */
const activeTab = computed<FavoritesTab>(() => {
  const tab = route.query.tab;
  return typeof tab === "string" && (TAB_KEYS as readonly string[]).includes(tab)
    ? (tab as FavoritesTab)
    : "playlist";
});

const onTabSwitch = (key: string): void => {
  router.replace({ query: { ...route.query, tab: key } });
};

const tabs = computed(() => [
  { key: "playlist" satisfies FavoritesTab, label: t("favorites.tabs.playlist") },
  { key: "album" satisfies FavoritesTab, label: t("favorites.tabs.album") },
  { key: "artist" satisfies FavoritesTab, label: t("favorites.tabs.artist") },
]);

/** 当前 tab 收藏列表引用，页头统计取其条目数 */
const favoritesListRef = shallowRef<InstanceType<typeof AccountFavoritesList> | null>(null);

const countMeta = computed(() => favoritesListRef.value?.count ?? 0);

const countKey = computed(() =>
  activeTab.value === "artist"
    ? "common.totalArtists"
    : activeTab.value === "album"
      ? "common.totalAlbums"
      : "common.totalPlaylists",
);
</script>

<template>
  <div class="s-safe-page flex flex-col h-full">
    <!-- 顶栏 -->
    <div class="shrink-0 px-5 pb-2 lt-compact:px-4">
      <div
        class="flex items-baseline gap-4 mt-2 mb-4 min-w-0 lt-compact:mt-1 lt-compact:mb-2 lt-compact:flex-col lt-compact:items-start lt-compact:gap-1"
      >
        <h1 class="text-3xl font-bold text-on-surface shrink-0 text-balance lt-compact:text-2xl">
          {{ t("favorites.title") }}
        </h1>
        <Transition name="fade" mode="out-in">
          <span
            v-if="countMeta > 0"
            :key="activeTab"
            class="text-sm text-on-surface-variant/50 truncate"
          >
            {{ t(countKey, { count: countMeta }) }}
          </span>
        </Transition>
      </div>
      <STabs :model-value="activeTab" :tabs="tabs" @update:model-value="onTabSwitch" />
    </div>
    <!-- 收藏内容：按 tab 复用账号收藏列表 -->
    <AccountFavoritesList :key="activeTab" ref="favoritesListRef" :tab="activeTab" />
  </div>
</template>
