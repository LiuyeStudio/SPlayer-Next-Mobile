<script setup lang="ts">
defineOptions({ name: "Home" });

import type { Track } from "@shared/types/player";
import type { CoverItem } from "@/types/artist";
import { useHomeHeader } from "@/composables/home/useHomeHeader";
import { useDailyRecommend } from "@/composables/home/useDailyRecommend";
import { useContinueListening } from "@/composables/home/useContinueListening";
import { useQuickActions } from "@/composables/home/useQuickActions";
import { useHomeDiscover } from "@/composables/home/useHomeDiscover";
import { useHomeInlineStats } from "@/composables/home/useHomeInlineStats";
import { useRevealStagger } from "@/composables/home/useRevealStagger";
import { useFloatingPlayerBar } from "@/composables/useFloatingPlayerBar";
import { navigateToPlaylist, navigateToArtist, navigateToAlbum } from "@/utils/navigate";
import * as player from "@/core/player";
import { resolveTrackCover } from "@shared/utils/track";

const { t } = useI18n();
const { isFloatingBar } = useFloatingPlayerBar();

/** 页面容器，承载进视口交错动效 */
const pageEl = ref<HTMLElement | null>(null);
useRevealStagger(pageEl);

/** 头部问候语与副文案 */
const { greetingTitle, greetingSub, load: loadHeader } = useHomeHeader();
/** 问候区 inline 统计徽标 */
const { badges: statsBadges, pending: statsPending, load: loadInlineStats } = useHomeInlineStats();
/** 重点推荐 */
const {
  hero,
  loading: heroLoading,
  playAll: playHero,
  addToQueue: addHeroToQueue,
  load: loadHero,
} = useDailyRecommend();
/** 快捷入口 */
const { quickActions } = useQuickActions();

/** 继续聆听 / 反复聆听 */
const {
  items: continueItems,
  title: continueTitle,
  subtitle: continueSubtitle,
  load: loadContinue,
} = useContinueListening();
/** 继续聆听区加载标记，加载中展示骨架 */
const continuePending = ref(true);

/** 推荐内容：推荐歌单 / 雷达 / 歌手 / 新碟 */
const {
  recommendSource,
  recommendPlaylists,
  recommendTitle,
  recommendSubtitle,
  radarPlaylists,
  artists,
  newAlbums,
  load: loadDiscover,
} = useHomeDiscover();
/** 推荐区加载标记，各横滑轨加载中展示骨架 */
const discoverPending = ref(true);

onMounted(() => {
  void loadHeader();
  void loadInlineStats();
  void loadHero();
  void loadContinueSection();
  void loadDiscoverSection();
});

/** 拉取继续聆听并维护骨架状态 */
const loadContinueSection = async (): Promise<void> => {
  continuePending.value = true;
  await loadContinue();
  continuePending.value = false;
};

/** 继续聆听条目映射为封面卡片，副标题携带歌手与播放次数 */
const continueCards = computed<CoverItem[]>(() =>
  continueItems.value.map((item) => ({
    id: `${item.track.source}:${item.track.id}`,
    title: item.track.title,
    cover: resolveTrackCover(item.track),
    subtitle: `${artistName(item.track)} · ${t("home.continue.playCount", { count: item.playCount }, item.playCount)}`,
    trackCount: item.playCount,
  })),
);

/** 卡片 ID 到原曲目的映射，点击卡片时还原为曲目播放 */
const continueTrackById = computed(
  () =>
    new Map(
      continueItems.value.map((item) => [`${item.track.source}:${item.track.id}`, item.track]),
    ),
);

/**
 * 点击继续聆听卡片，还原原曲目并立即播放
 * @param item - 被点击的封面卡片
 */
const openContinue = (item: CoverItem): void => {
  const track = continueTrackById.value.get(item.id);
  if (track) void player.playNow(track);
};

/** 拉取推荐内容并维护骨架状态 */
const loadDiscoverSection = async (): Promise<void> => {
  discoverPending.value = true;
  await loadDiscover();
  discoverPending.value = false;
};

/** 拼接歌手名 */
const artistName = (track: Track): string => track.artists.map((artist) => artist.name).join(" / ");

/** 打开歌单详情 */
const openPlaylist = (item: CoverItem): void => {
  navigateToPlaylist(item.id, { source: recommendSource.value, name: item.title });
};

/** 打开歌手页 */
const openArtist = (item: CoverItem): void => {
  navigateToArtist(item.title, { source: "netease", artistId: item.id });
};

/** 打开专辑页 */
const openAlbum = (item: CoverItem): void => {
  navigateToAlbum(item.title, { source: "netease", albumId: item.id });
};
</script>

<template>
  <div
    ref="pageEl"
    class="s-safe-page s-page-scroll h-full overflow-y-auto [scrollbar-gutter:stable]"
  >
    <div
      class="mx-auto flex max-w-[1400px] flex-col gap-6 px-6 pt-6 lt-compact:gap-5 lt-compact:px-4 lt-compact:pt-4"
      :class="isFloatingBar ? 'pb-28' : 'pb-10'"
    >
      <!-- 问候与 inline 统计 -->
      <header class="flex flex-col gap-2">
        <h1 class="text-3xl font-bold text-on-surface text-balance lt-compact:text-2xl">
          {{ greetingTitle }}
        </h1>
        <p class="text-sm text-on-surface-variant/70">{{ greetingSub }}</p>
        <div class="flex flex-wrap items-center gap-2">
          <template v-if="statsPending">
            <div
              v-for="i in 3"
              :key="i"
              class="h-6 w-24 animate-pulse rounded-full bg-surface-alt"
              :style="{ animationDelay: `${i * 100}ms` }"
            />
          </template>
          <template v-else>
            <span
              v-for="badge in statsBadges"
              :key="badge.key"
              class="rounded-full bg-primary/10 px-3 py-1 text-xs font-medium text-primary"
            >
              {{ badge.text }}
            </span>
          </template>
        </div>
      </header>
      <!-- 大卡片推荐区 -->
      <div data-reveal>
        <HeroCards
          :hero="hero"
          :loading="heroLoading"
          @play="playHero"
          @add-queue="addHeroToQueue"
        />
      </div>
      <!-- 金刚区 -->
      <QuickActionRow data-reveal :actions="quickActions" />
      <!-- 继续聆听 / 反复聆听：与推荐轨一致的横滑轨样式 -->
      <CoverRail
        v-if="continuePending || continueItems.length > 0"
        data-reveal
        :loading="continuePending"
        :title="continueTitle"
        :subtitle="continueSubtitle || undefined"
        :items="continueCards"
        @click="openContinue"
      />
      <div v-else data-reveal class="flex flex-col gap-3">
        <SectionHeader :title="continueTitle" />
        <div
          class="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-on-surface/12 py-10 text-on-surface-variant/40"
        >
          <IconLucideHeadphones class="size-7" />
          <span class="text-sm">{{ t("home.continue.empty") }}</span>
        </div>
      </div>
      <!-- 推荐歌单 / 专属歌单 -->
      <CoverRail
        v-if="discoverPending || recommendPlaylists.length > 0"
        data-reveal
        :loading="discoverPending"
        :title="recommendTitle"
        :subtitle="recommendSubtitle"
        :items="recommendPlaylists"
        @click="openPlaylist"
      />
      <!-- 雷达歌单 -->
      <CoverRail
        v-if="discoverPending || radarPlaylists.length > 0"
        data-reveal
        :loading="discoverPending"
        :title="t('home.radar.title')"
        :subtitle="t('home.radar.subtitle')"
        :items="radarPlaylists"
        @click="openPlaylist"
      />
      <!-- 歌手推荐 -->
      <CoverRail
        v-if="discoverPending || artists.length > 0"
        data-reveal
        :loading="discoverPending"
        :title="t('home.artists.title')"
        :subtitle="t('home.artists.subtitle')"
        :items="artists"
        type="artist"
        @click="openArtist"
      />
      <!-- 新碟上架 -->
      <CoverRail
        v-if="discoverPending || newAlbums.length > 0"
        data-reveal
        :loading="discoverPending"
        :title="t('home.albums.title')"
        :subtitle="t('home.albums.subtitle')"
        :items="newAlbums"
        @click="openAlbum"
      />
    </div>
  </div>
</template>

<style scoped>
/* 区块首次进入视口时交错上浮，由 useRevealStagger 加 reveal-in */
[data-reveal] {
  opacity: 0;
  transform: translateY(14px);
  transition:
    opacity 0.45s ease-out,
    transform 0.45s ease-out;
}

[data-reveal].reveal-in {
  opacity: 1;
  transform: none;
}

@media (prefers-reduced-motion: reduce) {
  [data-reveal] {
    opacity: 1;
    transform: none;
    transition: none;
  }
}
</style>
