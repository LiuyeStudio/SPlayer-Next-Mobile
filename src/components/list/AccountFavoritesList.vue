<script setup lang="ts">
import type { FavoritesTab } from "@/types/collection";

defineOptions({ name: "AccountFavoritesList" });

import type { CoverItem } from "@/types/artist";
import { can } from "@/platform/capabilities";
import { useOnlineFeatures } from "@/composables/useOnlineFeatures";
import { useUserStore } from "@/stores/user";
import {
  albumsToCoverItems,
  artistsToCoverItems,
  playlistToCoverItem,
} from "@/utils/format/coverItem";
import CoverList from "@/components/list/CoverList.vue";
import IconLucideListMusic from "~icons/lucide/list-music";
import IconLucideDisc3 from "~icons/lucide/disc-3";
import IconLucideUser from "~icons/lucide/user";

const props = defineProps<{
  /** 当前展示的收藏类型 */
  tab: FavoritesTab;
  /** 搜索关键词，按标题与副标题（歌手名）过滤 */
  search?: string;
}>();

const { t } = useI18n();
const router = useRouter();
const user = useUserStore();
const { availability } = useOnlineFeatures();

/** 当前设备是否开启在线能力 */
const deviceSupportsOnline = can("onlinePlatform");
/** 收藏内容由网易云网页接口承载，是否可展示由当前路由和账号共同决定 */
const favorites = computed(() => availability.value.favorites);
const onlineAvailable = computed(
  () => deviceSupportsOnline && favorites.value.state === "available",
);
const platformName = computed(() => t(`search.platformNames.${favorites.value.selectedPlatform}`));
const unavailableTitle = computed(() =>
  favorites.value.state === "loginRequired"
    ? t("online.pages.favoritesLoginTitle")
    : t("online.pages.favoritesUnavailableTitle", { platform: platformName.value }),
);
const unavailableHint = computed(() =>
  favorites.value.state === "loginRequired"
    ? t("online.loginRequired.netease")
    : t("online.pages.unavailableHint"),
);

const emptyIcon = computed(
  () =>
    ({ playlist: IconLucideListMusic, album: IconLucideDisc3, artist: IconLucideUser })[props.tab],
);

const playlistItems = computed<CoverItem[]>(() =>
  user.subscribedPlaylists.map((pl) => ({
    ...playlistToCoverItem(pl),
    subtitle: pl.trackCount ? t("common.totalSongs", { count: pl.trackCount }) : "",
  })),
);

const albumItems = computed<CoverItem[]>(() => albumsToCoverItems(user.albums));

const artistItems = computed<CoverItem[]>(() => artistsToCoverItems(user.artists));

/** 按搜索关键词过滤收藏条目 */
const filterBySearch = (list: CoverItem[]): CoverItem[] => {
  const keyword = (props.search ?? "").trim().toLowerCase();
  if (!keyword) return list;
  return list.filter(
    (item) =>
      item.title.toLowerCase().includes(keyword) ||
      (item.subtitle?.toLowerCase().includes(keyword) ?? false),
  );
};

const items = computed<CoverItem[]>(() => {
  if (props.tab === "playlist") return filterBySearch(playlistItems.value);
  if (props.tab === "album") return filterBySearch(albumItems.value);
  return filterBySearch(artistItems.value);
});

/** 条目数量，供页头统计展示 */
const count = computed(() => items.value.length);
defineExpose({ count });

/**
 * 打开收藏条目详情，歌手与歌单/专辑分别走各自详情路由
 * @param item - 被点击的封面卡片
 */
const handleClick = (item: CoverItem): void => {
  if (props.tab === "artist") {
    router.push(`/artist/netease/${encodeURIComponent(item.id)}`);
  } else {
    router.push(`/collection/netease/${props.tab}/${encodeURIComponent(item.id)}`);
  }
};
</script>

<template>
  <div class="flex flex-col h-full">
    <!-- 网易云兜底时明确说明集合的实际来源 -->
    <div
      v-if="onlineAvailable && favorites.fallback"
      class="mx-5 mb-2 shrink-0 rounded-lg border border-primary/15 bg-primary/5 px-3 py-2 text-xs text-on-surface-variant/80 lt-compact:mx-4"
    >
      {{
        t("online.fallbackNote", {
          platform: platformName,
          feature: t("online.features.favorites"),
        })
      }}
    </div>
    <!-- 在线能力不可用：保留页面并提示 -->
    <CapabilityUnavailable v-if="!deviceSupportsOnline" :hint="t('capability.onlineHint')" />
    <!-- 所选平台无能力或网易云未登录：不再误用平台登录态 -->
    <CapabilityUnavailable
      v-else-if="!onlineAvailable"
      :title="unavailableTitle"
      :hint="unavailableHint"
    >
      <div class="mt-4 flex items-center justify-center gap-2">
        <SButton variant="secondary" size="small" @click="router.push('/search')">
          <template #icon><IconLucideSearch /></template>
          {{ t("online.actions.search") }}
        </SButton>
        <SButton variant="secondary" size="small" @click="router.push('/settings')">
          <template #icon><IconLucideSettings /></template>
          {{ t("online.actions.settings") }}
        </SButton>
      </div>
    </CapabilityUnavailable>
    <!-- 收藏内容 -->
    <Transition v-else name="fade" mode="out-in" :duration="150">
      <CoverList
        v-if="items.length > 0"
        :key="tab"
        :items="items"
        :type="tab === 'artist' ? 'artist' : 'default'"
        :min-size="tab === 'artist' ? 120 : 140"
        :padding-x="20"
        :padding-top="8"
        :padding-bottom="20"
        @click="handleClick"
      />
      <div v-else :key="`empty-${tab}`" class="flex-1 flex items-center justify-center">
        <div class="text-center text-on-surface-variant/50">
          <component :is="emptyIcon" class="size-12 mx-auto mb-3 opacity-30" />
          <div class="text-sm">
            {{ search?.trim() ? t("search.noResults") : t("favorites.empty") }}
          </div>
        </div>
      </div>
    </Transition>
  </div>
</template>
