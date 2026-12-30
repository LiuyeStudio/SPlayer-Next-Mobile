<script setup lang="ts">
import type { CommentSource, CommentTab, MusicCommentPage } from "@shared/types/comment";
import { ALL_PLATFORMS, type Platform } from "@shared/types/platform";
import { useStatusStore } from "@/stores/status";
import { toast } from "@/composables/useToast";
import { useResponsiveLayout } from "@/composables/useResponsiveLayout";
import { useSheetDragClose } from "@/composables/useSheetDragClose";
import { registerAndroidDismiss } from "@/composables/useAndroidDismissStack";
import { formatDate } from "@/utils/time";
import IconLucideThumbsUp from "~icons/lucide/thumbs-up";

const { t } = useI18n();
const status = useStatusStore();
const { isCompact } = useResponsiveLayout();

const {
  sheetStyle: commentsSheetStyle,
  release: releaseCommentsSheet,
  onTouchStart,
  onTouchMove,
  onTouchEnd,
  onTouchCancel,
} = useSheetDragClose({
  onClose: () => {
    // 先释放内联位移，让离开过渡从当前手指位置继续
    releaseCommentsSheet();
    status.commentsOpen = false;
  },
});

// 窄屏评论抽屉自绘于 Teleport，打开期间注册到返回键浮层栈
watchEffect((onCleanup) => {
  if (!status.commentsOpen) return;
  onCleanup(registerAndroidDismiss(() => (status.commentsOpen = false)));
});

/** 评论标题：跟随当前曲目，与居中弹窗共用 */
const commentsTitle = computed(() =>
  status.commentsTrack
    ? t("comments.title", { name: status.commentsTrack.title })
    : t("comments.name"),
);

const sources = shallowRef<CommentSource[]>([]);
const sourceId = ref("");
const activeTab = ref<"hot" | "new">("hot");
const loadingCount = ref(0);
const error = ref("");
const listScrollRef = ref<HTMLElement | null>(null);
let loadingEpoch = 0;
let suppressSourceRefresh = false;
const pages = reactive<Record<"hot" | "new", MusicCommentPage>>({
  hot: { list: [], total: 0, page: 1, limit: 20 },
  new: { list: [], total: 0, page: 1, limit: 20 },
});
/** 各标签已加载的页码范围，用于判断还能向上/向下拼接 */
const loadedRange = reactive<Record<"hot" | "new", { first: number; last: number }>>({
  hot: { first: 1, last: 1 },
  new: { first: 1, last: 1 },
});
/** 后端已无更多数据（最后一页未返回游标） */
const exhausted = reactive<Record<"hot" | "new", boolean>>({ hot: false, new: false });
/** 各标签的拼接加载进行中标记，防止滚动触发的重复请求 */
const typeLoading = reactive<Record<"hot" | "new", boolean>>({ hot: false, new: false });
const pageCursors = reactive<Record<"hot" | "new", Record<number, string>>>({
  hot: { 1: "" },
  new: { 1: "" },
});
const requestTokens = reactive<Record<"hot" | "new", number>>({
  hot: 0,
  new: 0,
});

const SOURCE_PLATFORM_ALIASES: Readonly<Record<Platform, readonly string[]>> = {
  netease: ["netease", "wy", "163"],
  qqmusic: ["qqmusic", "qq", "tx"],
  kugou: ["kugou", "kg"],
  kuwo: ["kuwo", "kw"],
  migu: ["migu", "mg"],
};

/** 从曲目来源推导平台，未知插件源保持为空以避免错误匹配其他平台 */
const trackPlatform = computed<Platform | null>(() => {
  const track = status.commentsTrack;
  if (!track) return null;
  const direct = ALL_PLATFORMS.find((platform) => platform === track.source);
  if (direct) return direct;
  if (track.source !== "plugin") return null;
  const pluginSource = String(track.plugin?.source ?? "").toLowerCase();
  return (
    ALL_PLATFORMS.find((platform) => SOURCE_PLATFORM_ALIASES[platform].includes(pluginSource)) ??
    null
  );
});

const availableSources = computed(() => {
  const track = status.commentsTrack;
  if (!track) return sources.value;
  if (track.source === "plugin") {
    if (trackPlatform.value) {
      return sources.value.filter((source) => source.platform === trackPlatform.value);
    }
    return sources.value.filter(
      (source) =>
        source.kind === "plugin" &&
        source.pluginId === track.plugin?.pluginId &&
        source.pluginSource === track.plugin?.source,
    );
  }
  return trackPlatform.value
    ? sources.value.filter((source) => source.platform === trackPlatform.value)
    : sources.value;
});
const sourceOptions = computed(() =>
  availableSources.value.map((source) => ({ value: source.id, label: source.name })),
);
const selectedSource = computed(() => sources.value.find((source) => source.id === sourceId.value));
const supportedTabs = computed<CommentTab[]>(() => selectedSource.value?.tabs ?? ["hot", "new"]);
const tabs = computed(() =>
  supportedTabs.value.map((key) => ({
    key,
    label: `${t(`comments.${key}`)} (${pages[key].total})`,
  })),
);

const loading = computed(() => loadingCount.value > 0);
const page = computed(() => pages[activeTab.value]);
const maxPage = computed(() =>
  Math.max(1, Math.ceil(page.value.total / Math.max(1, page.value.limit))),
);

const makeContextKey = (track: { id: string; extId?: string; source: string }, source: string) =>
  `${track.source}\n${track.id}\n${track.extId ?? ""}\n${source}`;

const loadSources = async (): Promise<void> => {
  sources.value = await window.api.comments.sources();
  const preferred = availableSources.value.find((source) => source.id === sourceId.value);
  const nextSource = preferred?.id || availableSources.value[0]?.id || "";
  error.value = nextSource
    ? ""
    : sources.value.length > 0
      ? t("comments.unsupported")
      : t("comments.noSource");
  suppressSourceRefresh = true;
  sourceId.value = nextSource;
  await nextTick();
  suppressSourceRefresh = false;
};

const resetPages = (): void => {
  requestTokens.hot += 1;
  requestTokens.new += 1;
  pages.hot = { list: [], total: 0, page: 1, limit: 20 };
  pages.new = { list: [], total: 0, page: 1, limit: 20 };
  pageCursors.hot = { 1: "" };
  pageCursors.new = { 1: "" };
  loadedRange.hot = { first: 1, last: 1 };
  loadedRange.new = { first: 1, last: 1 };
  exhausted.hot = false;
  exhausted.new = false;
};

/**
 * 拉取一页评论并按模式拼进列表
 * @param type - 评论标签
 * @param pageNo - 目标页码
 * @param mode - replace 重置列表，append 向下拼接，prepend 向上拼接并保持阅读位置
 */
const loadPage = async (
  type: "hot" | "new",
  pageNo: number,
  mode: "append" | "prepend" | "replace" = "replace",
): Promise<void> => {
  const track = status.commentsTrack;
  if (!track || !sourceId.value) return;
  if (typeLoading[type] || (mode !== "replace" && exhausted[type])) return;
  const token = requestTokens[type] + 1;
  requestTokens[type] = token;
  const contextKey = makeContextKey(track, sourceId.value);
  const epoch = loadingEpoch;
  const scrollEl = listScrollRef.value;
  // 向上拼接前记录阅读位置，渲染后按高度差补偿滚动量
  const prevTop = scrollEl?.scrollTop ?? 0;
  const prevHeight = scrollEl?.scrollHeight ?? 0;
  typeLoading[type] = true;
  loadingCount.value += 1;
  error.value = "";
  try {
    const result = await window.api.comments.get({
      sourceId: sourceId.value,
      track: toRaw(track),
      type,
      page: pageNo,
      limit: pages[type].limit,
      cursor: pageCursors[type][pageNo],
    });
    if (!result.ok) throw new Error(result.error);
    if (!status.commentsOpen || requestTokens[type] !== token) return;
    const currentTrack = status.commentsTrack;
    if (!currentTrack || makeContextKey(currentTrack, sourceId.value) !== contextKey) return;
    const data = result.data;
    const known = new Set(pages[type].list.map((item) => item.id));
    const fresh = data.list.filter((item) => !known.has(item.id));
    if (data.nextCursor) pageCursors[type][pageNo + 1] = data.nextCursor;
    if (mode === "prepend") {
      pages[type] = { ...data, list: [...fresh, ...pages[type].list] };
      loadedRange[type].first = pageNo;
      await nextTick();
      if (scrollEl) scrollEl.scrollTop = prevTop + (scrollEl.scrollHeight - prevHeight);
      return;
    }
    if (mode === "append") {
      pages[type] = { ...data, list: [...pages[type].list, ...fresh] };
      loadedRange[type].last = pageNo;
      if (!data.nextCursor) exhausted[type] = true;
      return;
    }
    pages[type] = data;
    loadedRange[type] = { first: pageNo, last: pageNo };
    exhausted[type] = !data.nextCursor;
  } catch (err) {
    if (!status.commentsOpen || requestTokens[type] !== token) return;
    error.value = err instanceof Error ? err.message : String(err);
    toast.error(error.value);
  } finally {
    typeLoading[type] = false;
    if (epoch === loadingEpoch) loadingCount.value = Math.max(0, loadingCount.value - 1);
  }
};

const refresh = async (): Promise<void> => {
  resetPages();
  if (!sourceId.value) return;
  if (!supportedTabs.value.includes(activeTab.value)) activeTab.value = supportedTabs.value[0];
  await Promise.all(supportedTabs.value.map((type) => loadPage(type, 1)));
  await nextTick();
  listScrollRef.value?.scrollTo({ top: 0 });
};

/** 滚动到列表边缘时自动拼接下一页/上一页 */
const onListScroll = (): void => {
  const el = listScrollRef.value;
  if (!el) return;
  const type = activeTab.value;
  if (typeLoading[type] || pages[type].list.length === 0) return;
  if (el.scrollTop + el.clientHeight >= el.scrollHeight - 240) {
    const next = loadedRange[type].last + 1;
    if (!exhausted[type] && next <= maxPage.value) void loadPage(type, next, "append");
  } else if (el.scrollTop <= 80 && loadedRange[type].first > 1) {
    const prev = loadedRange[type].first - 1;
    if (pageCursors[type][prev] !== undefined) void loadPage(type, prev, "prepend");
  }
};

watch(
  () => status.commentsOpen,
  async (open) => {
    if (!open) {
      loadingEpoch += 1;
      loadingCount.value = 0;
      requestTokens.hot += 1;
      requestTokens.new += 1;
      return;
    }
    await loadSources();
    await refresh();
  },
);

watch(sourceId, (next, prev) => {
  if (suppressSourceRefresh || !status.commentsOpen || !next || next === prev) return;
  refresh().catch(() => {});
});

watch(activeTab, async (next, prev) => {
  if (!status.commentsOpen || next === prev) return;
  await nextTick();
  listScrollRef.value?.scrollTo({ top: 0 });
});
</script>

<template>
  <!-- 移动端：底部抽屉，与播放列表抽屉保持同一交互范式 -->
  <Teleport v-if="isCompact" to="body">
    <Transition name="comments-sheet" appear>
      <div v-if="status.commentsOpen" class="fixed inset-0 z-300 flex flex-col justify-end">
        <div
          class="absolute inset-0 bg-black/45"
          @click="status.commentsOpen = false"
          @touchstart="onTouchStart"
          @touchmove="onTouchMove"
          @touchend="onTouchEnd"
          @touchcancel="onTouchCancel"
        />
        <div
          class="relative flex h-[80vh] flex-col rounded-t-3xl border-t border-cover/15 bg-cover/10 backdrop-blur-2xl pb-[env(safe-area-inset-bottom)]"
          :style="commentsSheetStyle"
          @touchstart="onTouchStart"
          @touchmove="onTouchMove"
          @touchend="onTouchEnd"
          @touchcancel="onTouchCancel"
        >
          <div class="shrink-0 flex justify-center pt-3 pb-2 touch-none">
            <span class="h-1 w-12 rounded-full bg-cover/35" />
          </div>
          <div class="flex shrink-0 items-center gap-2 px-4 pb-1 text-cover">
            <div class="min-w-0 flex-1 truncate text-base font-medium">{{ commentsTitle }}</div>
            <SButton
              type="cover"
              variant="ghost"
              circle
              size="small"
              :loading="loading"
              :title="t('comments.refresh')"
              :aria-label="t('comments.refresh')"
              @click="refresh"
            >
              <template #icon><IconLucideRefreshCw /></template>
            </SButton>
          </div>
          <div class="flex min-h-0 flex-1 flex-col gap-3 px-4 pb-4 pt-2">
            <div class="flex shrink-0 items-center gap-3">
              <div class="min-w-0 flex-1">
                <STabs v-model="activeTab" :tabs="tabs" type="bar" size="medium" />
              </div>
              <div v-if="sourceOptions.length > 1" class="w-28 shrink-0">
                <SSelect
                  v-model="sourceId"
                  :options="sourceOptions"
                  :disabled="availableSources.length === 0 || loading"
                />
              </div>
            </div>

            <div
              v-if="!availableSources.length"
              class="flex flex-1 items-center justify-center text-on-surface-variant"
            >
              <div class="text-center text-on-surface-variant/60">
                <IconLucideMessageCircleOff class="mx-auto mb-4 size-14 opacity-30" />
                <div class="text-sm">{{ error || t("comments.noSource") }}</div>
              </div>
            </div>
            <div
              v-else-if="error && page.list.length === 0"
              class="flex flex-1 flex-col items-center justify-center gap-3"
            >
              <div class="text-sm text-on-surface-variant">{{ error }}</div>
              <SButton variant="outline" @click="loadPage(activeTab, 1, 'replace')">
                {{ t("common.retry") }}
              </SButton>
            </div>
            <div
              v-else-if="page.list.length === 0 && loading"
              class="flex flex-1 items-center justify-center text-on-surface-variant"
            >
              <div class="text-center text-on-surface-variant/60">
                <SLoading class="mx-auto mb-4 block text-4xl text-primary/70" />
                <div class="text-sm">{{ t("comments.loading") }}</div>
              </div>
            </div>
            <div
              v-else-if="page.list.length === 0"
              class="flex flex-1 items-center justify-center text-on-surface-variant"
            >
              <div class="text-center text-on-surface-variant/60">
                <IconLucideMessageCircleOff class="mx-auto mb-4 size-14 opacity-30" />
                <div class="text-sm">{{ t("comments.empty") }}</div>
              </div>
            </div>
            <div
              v-else
              ref="listScrollRef"
              class="min-h-0 flex-1 overflow-y-auto pr-1"
              @scroll.passive="onListScroll"
            >
              <div class="space-y-1.5">
                <SCard v-for="item in page.list" :key="item.id" size="small" radius="lg">
                  <div class="flex gap-3">
                    <SImg
                      v-if="item.avatar"
                      :src="item.avatar"
                      class="h-9 w-9 shrink-0 rounded-full ring-1 ring-black/10 dark:ring-white/10"
                      alt=""
                    />
                    <div v-else class="h-9 w-9 shrink-0 rounded-full bg-on-surface/8" />
                    <div class="min-w-0 flex-1">
                      <div class="flex items-start justify-between gap-3">
                        <div class="min-w-0">
                          <div class="truncate text-sm font-medium">{{ item.userName }}</div>
                          <div class="mt-0.5 flex gap-2 text-xs text-on-surface-variant">
                            <span v-if="item.time">{{ formatDate(item.time) }}</span>
                            <span v-if="item.location">
                              {{ t("comments.location", { location: item.location }) }}
                            </span>
                          </div>
                        </div>
                        <div
                          v-if="item.likedCount != null"
                          class="flex shrink-0 items-center gap-1 text-xs tabular-nums text-on-surface-variant"
                        >
                          <IconLucideThumbsUp class="size-3.5" />
                          <span>{{ item.likedCount }}</span>
                        </div>
                      </div>
                      <p class="mt-2 whitespace-pre-wrap break-words text-sm leading-6">
                        {{ item.text }}
                      </p>
                      <div
                        v-if="item.images?.length"
                        class="mt-2 grid w-fit max-w-full grid-cols-3 gap-1.5"
                      >
                        <SImg
                          v-for="(image, index) in item.images"
                          :key="image"
                          :src="image"
                          :alt="`${item.userName} ${index + 1}`"
                          :class="[
                            'aspect-square max-w-full rounded-lg ring-1 ring-black/10 dark:ring-white/10',
                            item.images.length === 1 ? 'w-48' : 'w-24',
                          ]"
                        />
                      </div>
                      <div
                        v-if="item.reply?.length"
                        class="mt-2 rounded-md bg-on-surface/5 px-3 py-2"
                      >
                        <div
                          v-for="reply in item.reply"
                          :key="reply.id"
                          class="text-xs leading-5 text-on-surface-variant"
                        >
                          <span class="font-medium text-on-surface">{{ reply.userName }}：</span>
                          {{ reply.text }}
                        </div>
                      </div>
                    </div>
                  </div>
                </SCard>
              </div>
              <div v-if="typeLoading[activeTab]" class="flex justify-center py-3">
                <SLoading class="size-5 text-primary/70" />
              </div>
              <div
                v-else-if="exhausted[activeTab]"
                class="py-3 text-center text-xs text-on-surface-variant/60"
              >
                {{ t("comments.end") }}
              </div>
            </div>
          </div>
        </div>
      </div>
    </Transition>
  </Teleport>
  <SDialog
    v-else
    v-model:open="status.commentsOpen"
    :title="commentsTitle"
    width="min(860px, 92vw)"
    height="min(720px, 84vh)"
    destroy-on-close
  >
    <template #header-actions>
      <SButton
        variant="ghost"
        circle
        size="small"
        :loading="loading"
        :title="t('comments.refresh')"
        :aria-label="t('comments.refresh')"
        @click="refresh"
      >
        <template #icon><IconLucideRefreshCw /></template>
      </SButton>
    </template>
    <div class="flex h-full min-h-0 flex-col gap-3 px-5 pb-4">
      <div class="flex shrink-0 items-center gap-3">
        <div class="min-w-0 flex-1">
          <STabs v-model="activeTab" :tabs="tabs" type="bar" size="medium" />
        </div>
        <div v-if="sourceOptions.length > 1" class="w-28 shrink-0">
          <SSelect
            v-model="sourceId"
            :options="sourceOptions"
            :disabled="availableSources.length === 0 || loading"
          />
        </div>
      </div>

      <div
        v-if="!availableSources.length"
        class="flex flex-1 items-center justify-center text-on-surface-variant"
      >
        <div class="text-center text-on-surface-variant/60">
          <IconLucideMessageCircleOff class="mx-auto mb-4 size-14 opacity-30" />
          <div class="text-sm">{{ error || t("comments.noSource") }}</div>
        </div>
      </div>
      <div
        v-else-if="error && page.list.length === 0"
        class="flex flex-1 flex-col items-center justify-center gap-3"
      >
        <div class="text-sm text-on-surface-variant">{{ error }}</div>
        <SButton variant="outline" @click="loadPage(activeTab, 1, 'replace')">
          {{ t("common.retry") }}
        </SButton>
      </div>
      <div
        v-else-if="page.list.length === 0 && loading"
        class="flex flex-1 items-center justify-center text-on-surface-variant"
      >
        <div class="text-center text-on-surface-variant/60">
          <SLoading class="mx-auto mb-4 block text-4xl text-primary/70" />
          <div class="text-sm">{{ t("comments.loading") }}</div>
        </div>
      </div>
      <div
        v-else-if="page.list.length === 0"
        class="flex flex-1 items-center justify-center text-on-surface-variant"
      >
        <div class="text-center text-on-surface-variant/60">
          <IconLucideMessageCircleOff class="mx-auto mb-4 size-14 opacity-30" />
          <div class="text-sm">{{ t("comments.empty") }}</div>
        </div>
      </div>
      <div
        v-else
        ref="listScrollRef"
        class="min-h-0 flex-1 overflow-y-auto pr-1"
        @scroll.passive="onListScroll"
      >
        <div class="space-y-1.5">
          <SCard v-for="item in page.list" :key="item.id" size="small" radius="lg">
            <div class="flex gap-3">
              <SImg
                v-if="item.avatar"
                :src="item.avatar"
                class="h-9 w-9 shrink-0 rounded-full ring-1 ring-black/10 dark:ring-white/10"
                alt=""
              />
              <div v-else class="h-9 w-9 shrink-0 rounded-full bg-on-surface/8" />
              <div class="min-w-0 flex-1">
                <div class="flex items-start justify-between gap-3">
                  <div class="min-w-0">
                    <div class="truncate text-sm font-medium">{{ item.userName }}</div>
                    <div class="mt-0.5 flex gap-2 text-xs text-on-surface-variant">
                      <span v-if="item.time">{{ formatDate(item.time) }}</span>
                      <span v-if="item.location">
                        {{ t("comments.location", { location: item.location }) }}
                      </span>
                    </div>
                  </div>
                  <div
                    v-if="item.likedCount != null"
                    class="flex shrink-0 items-center gap-1 text-xs tabular-nums text-on-surface-variant"
                  >
                    <IconLucideThumbsUp class="size-3.5" />
                    <span>{{ item.likedCount }}</span>
                  </div>
                </div>
                <p class="mt-2 whitespace-pre-wrap break-words text-sm leading-6">
                  {{ item.text }}
                </p>
                <div
                  v-if="item.images?.length"
                  class="mt-2 grid w-fit max-w-full grid-cols-3 gap-1.5"
                >
                  <SImg
                    v-for="(image, index) in item.images"
                    :key="image"
                    :src="image"
                    :alt="`${item.userName} ${index + 1}`"
                    :class="[
                      'aspect-square max-w-full rounded-lg ring-1 ring-black/10 dark:ring-white/10',
                      item.images.length === 1 ? 'w-48' : 'w-24',
                    ]"
                  />
                </div>
                <div v-if="item.reply?.length" class="mt-2 rounded-md bg-on-surface/5 px-3 py-2">
                  <div
                    v-for="reply in item.reply"
                    :key="reply.id"
                    class="text-xs leading-5 text-on-surface-variant"
                  >
                    <span class="font-medium text-on-surface">{{ reply.userName }}：</span>
                    {{ reply.text }}
                  </div>
                </div>
              </div>
            </div>
          </SCard>
        </div>
        <div v-if="typeLoading[activeTab]" class="flex justify-center py-3">
          <SLoading class="size-5 text-primary/70" />
        </div>
        <div
          v-else-if="exhausted[activeTab]"
          class="py-3 text-center text-xs text-on-surface-variant/60"
        >
          {{ t("comments.end") }}
        </div>
      </div>
    </div>
  </SDialog>
</template>

<style scoped>
.comments-sheet-enter-active,
.comments-sheet-leave-active {
  transition: opacity 220ms ease-out;
}

.comments-sheet-enter-active > div:last-child,
.comments-sheet-leave-active > div:last-child {
  transition: transform 260ms cubic-bezier(0.32, 0.72, 0, 1);
}

.comments-sheet-enter-from,
.comments-sheet-leave-to {
  opacity: 0;
}

.comments-sheet-leave-from > div:last-child {
  transform: translateY(var(--sheet-offset, 0px));
}

.comments-sheet-enter-from > div:last-child,
.comments-sheet-leave-to > div:last-child {
  transform: translateY(100%);
}
</style>
