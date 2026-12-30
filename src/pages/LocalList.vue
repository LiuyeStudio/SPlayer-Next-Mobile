<script setup lang="ts">
defineOptions({ name: "LocalList" });

import type { CoverItem } from "@/types/artist";
import type { AlbumSummary, ArtistSummary } from "@shared/types/library";
import { useLibraryStore } from "@/stores/library";
import CoverList from "@/components/list/CoverList.vue";
import { useCollectionScope } from "@/composables/useCollectionScope";
import AccountFavoritesList from "@/components/list/AccountFavoritesList.vue";
import { navigateToAlbum, navigateToArtist } from "@/utils/navigate";
import IconLucideUsers from "~icons/lucide/users";
import IconLucideUserRound from "~icons/lucide/user-round";
import IconLucideMusic from "~icons/lucide/music";
import IconLucideDisc3 from "~icons/lucide/disc-3";

type Mode = "artist" | "album";

const { t } = useI18n();
const route = useRoute();
const router = useRouter();
const libraryStore = useLibraryStore();
const { artistAvatars } = storeToRefs(libraryStore);

const mode: Mode = route.name === "album-list" ? "album" : "artist";
const { scope } = useCollectionScope(mode);

const searchQuery = ref("");
const favoritesRef = shallowRef<InstanceType<typeof AccountFavoritesList> | null>(null);
const cloudCount = computed(() => favoritesRef.value?.count ?? 0);

const source = shallowRef<ArtistSummary[] | AlbumSummary[]>([]);

/** 组装最终列表 */
const items = computed<CoverItem[]>(() => {
  const list: CoverItem[] =
    mode === "artist"
      ? source.value.map((item: ArtistSummary) => ({
          id: encodeURIComponent(item.name),
          title: item.name,
          cover: artistAvatars.value[item.name.trim().toLowerCase()] ?? item.cover,
          subtitle: t("common.totalSongs", { count: item.trackCount }),
          trackCount: item.trackCount,
        }))
      : (source.value as AlbumSummary[]).map((item) => ({
          id: encodeURIComponent(item.name),
          title: item.name,
          cover: item.cover,
          subtitle: item.artist || t("song.unknownArtist"),
          trackCount: item.trackCount,
        }));
  return list;
});

/** 搜索过滤后的列表，按标题与副标题（专辑为歌手名）匹配 */
const filteredItems = computed<CoverItem[]>(() => {
  const keyword = searchQuery.value.trim().toLowerCase();
  if (!keyword) return items.value;
  return items.value.filter(
    (item) =>
      item.title.toLowerCase().includes(keyword) ||
      (item.subtitle?.toLowerCase().includes(keyword) ?? false),
  );
});

const config = computed(() =>
  mode === "artist"
    ? {
        title: t("artist.label"),
        countIcon: IconLucideUsers,
        emptyIcon: IconLucideUserRound,
        coverType: "artist" as const,
        minSize: 120,
      }
    : {
        title: t("album.label"),
        countIcon: IconLucideDisc3,
        emptyIcon: IconLucideDisc3,
        coverType: "default" as const,
        minSize: 140,
      },
);

/** 页头计数文案，云端侧取 AccountFavoritesList 暴露的数量 */
const countLabel = computed(() =>
  mode === "artist"
    ? t("artist.totalArtists", {
        count: scope.value === "cloud" ? cloudCount.value : filteredItems.value.length,
      })
    : t("common.totalAlbums", {
        count: scope.value === "cloud" ? cloudCount.value : filteredItems.value.length,
      }),
);

/**
 * 打开歌手或专辑详情
 * @param item - 被点击的封面卡片
 */
const handleClick = (item: CoverItem): void => {
  if (mode === "artist") navigateToArtist(item.title);
  else navigateToAlbum(item.title);
};

onMounted(async () => {
  source.value =
    mode === "artist" ? await libraryStore.getArtistList() : await libraryStore.getAlbumList();
  // 拉取当前列表中尚未缓存的歌手头像
  if (mode === "artist") libraryStore.loadArtistAvatars();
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
            {{ config.title }}
          </h1>
          <span
            v-if="scope === 'local' ? items.length > 0 : cloudCount > 0"
            class="flex items-center gap-1 text-sm text-on-surface-variant/50"
          >
            <component :is="config.countIcon" class="size-3.5" />
            {{ countLabel }}
          </span>
        </div>
        <div class="flex items-center gap-2 lt-compact:shrink-0">
          <SInput
            v-model="searchQuery"
            :placeholder="t('common.search')"
            clearable
            round
            class="w-40 focus-within:w-56 lt-compact:hidden"
            data-search-input
          >
            <template #prefix>
              <IconLucideSearch class="size-4 text-on-surface-variant/40 shrink-0" />
            </template>
          </SInput>
          <CollectionScopeSwitch :section="mode" />
        </div>
      </div>
      <!-- 窄屏搜索框独占整行，压缩进按钮行会窄到无法聚焦唤起输入法 -->
      <div class="hidden lt-compact:block mb-4">
        <SInput
          v-model="searchQuery"
          :placeholder="t('common.search')"
          clearable
          round
          class="w-full"
          data-search-input
        >
          <template #prefix>
            <IconLucideSearch class="size-4 text-on-surface-variant/40 shrink-0" />
          </template>
        </SInput>
      </div>
    </div>
    <div class="flex-1 min-h-0">
      <!-- 云端侧展示当前登录账号收藏的歌手/专辑 -->
      <AccountFavoritesList
        v-if="scope === 'cloud'"
        ref="favoritesRef"
        :tab="mode"
        :search="searchQuery"
      />
      <template v-else>
        <CoverList
          v-if="filteredItems.length > 0"
          :items="filteredItems"
          :type="config.coverType"
          :min-size="config.minSize"
          :padding-x="20"
          :padding-bottom="24"
          @click="handleClick"
        />
        <div v-else class="h-full flex items-center justify-center">
          <div class="text-center text-on-surface-variant/50">
            <component :is="config.emptyIcon" class="size-12 mx-auto mb-3 opacity-30" />
            <div class="text-sm mb-1">
              {{ searchQuery.trim() ? t("search.noResults") : t("library.noLocalData") }}
            </div>
            <div v-if="!searchQuery.trim()" class="text-xs mb-4 opacity-70">
              {{ t("library.noLocalDataHint") }}
            </div>
            <SButton
              v-if="!searchQuery.trim()"
              type="primary"
              variant="secondary"
              @click="router.push('/library')"
            >
              <template #icon><IconLucideMusic /></template>
              {{ t("library.goLibrary") }}
            </SButton>
          </div>
        </div>
      </template>
    </div>
  </div>
</template>
