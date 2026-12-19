import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { nextTick } from "vue";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createPinia, setActivePinia } from "pinia";
import persistedState from "pinia-plugin-persistedstate";
import { createI18n } from "vue-i18n";
import { createMemoryHistory, createRouter } from "vue-router";
import type { Track } from "@shared/types/player";
import type { SongDetailResolution, SongDisplayPatch } from "@shared/types/songDisplay";
import { buildSongDisplay, SONG_DISPLAY_EMPTY_TEXT } from "@shared/utils/songDisplay";
import { useMediaStore } from "@/stores/media";
import SongDisplayMeta from "@/components/song/SongDisplayMeta.vue";
import DetailCover from "@/components/collection/DetailCover.vue";
import defaultFallback from "@/assets/images/song.jpg";
import MobileCoverPage from "./MobileCoverPage.vue";

vi.mock("@/utils/navigate", () => ({ navigateToArtist: vi.fn() }));
vi.mock("@/services/playerTransition", () => ({ setPlayerExpanded: vi.fn() }));
vi.mock("@/apis/song/netease", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/apis/song/netease")>();
  return { ...actual, fetchSongDetail: vi.fn() };
});

import { fetchSongDetail } from "@/apis/song/netease";

const mockWindowApi = {
  desktopLyric: { onConfigChange: vi.fn(() => () => {}) },
  taskbarLyric: { onConfigChange: vi.fn(() => () => {}) },
  dynamicIsland: { onConfigChange: vi.fn(() => () => {}) },
  nowPlaying: {
    update: vi.fn().mockResolvedValue(undefined),
    updatePlaybackState: vi.fn().mockResolvedValue(undefined),
    updateLyricLine: vi.fn().mockResolvedValue(undefined),
  },
  window: {
    onDesktopLyricVisibilityChange: vi.fn(() => () => {}),
    onDynamicIslandVisibilityChange: vi.fn(() => () => {}),
    onTaskbarLyricVisibilityChange: vi.fn(() => () => {}),
    isDesktopLyricOpen: vi.fn().mockResolvedValue(false),
    isDynamicIslandOpen: vi.fn().mockResolvedValue(false),
    isTaskbarLyricOpen: vi.fn().mockResolvedValue(false),
  },
};

/**
 * 创建带完整展示元数据的测试曲目
 * @param id - 曲目 ID，需在共享展示索引中保持唯一
 * @param overrides - 按用例覆盖的字段
 * @returns 测试曲目
 */
const createTrack = (id: string, overrides: Partial<Track> = {}): Track => ({
  id,
  source: "netease",
  title: `曲目 ${id}`,
  artists: [{ id: "artist-1", name: "测试歌手", avatar: "artist-avatar.jpg" }],
  album: {
    id: "album-1",
    name: "测试专辑",
    cover: "album-thumb.jpg",
    coverOriginal: "album-original.jpg",
  },
  duration: 200000,
  cover: "track-thumb.jpg",
  coverOriginal: "track-original.jpg",
  rating: { score: 9.2, max: 10 },
  facets: { genre: ["Rock"], mood: "Chill" },
  ...overrides,
});

/**
 * 挂载移动封面页，可按用例选择真实封面组件或占位
 * @param options - 预置曲目与封面渲染方式
 * @returns 挂载后的组件包装器
 */
const mountPage = (options: { track?: Track; realCover?: boolean } = {}): VueWrapper => {
  const pinia = createPinia().use(persistedState);
  setActivePinia(pinia);
  if (options.track) useMediaStore().track = options.track;
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: "/:pathMatch(.*)*", component: { template: "<div />" } }],
  });
  return mount(MobileCoverPage, {
    global: {
      plugins: [
        pinia,
        router,
        createI18n({ legacy: false, locale: "zh-CN", missingWarn: false, fallbackWarn: false }),
      ],
      stubs: { PlayerCover: !options.realCover, SMarquee: true },
      components: { DetailCover },
    },
  });
};

/** 创建一个可手动完成的异步结果 */
const deferred = <T>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
};

/** 读取元数据组件内部的展示模型 */
const metaDisplay = (wrapper: VueWrapper) => {
  const meta = wrapper.findComponent(SongDisplayMeta);
  return meta.vm.display as ReturnType<typeof buildSongDisplay>;
};

describe("移动封面页歌曲展示元数据", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(fetchSongDetail).mockReset().mockResolvedValue({});
    // @ts-expect-error 测试用的最小 API 外壳
    window.api = mockWindowApi;
  });

  it("全屏原图与列表缩略图共用评分、分面和封面候选", async () => {
    const track = createTrack("display-shared-model");
    const wrapper = mountPage();
    try {
      useMediaStore().track = track;
      await flushPromises();

      const meta = wrapper.findComponent(SongDisplayMeta);
      expect(meta.exists()).toBe(true);
      expect(meta.props("variant")).toBe("original");
      expect(meta.props("track")).toEqual(track);

      const listModel = buildSongDisplay(track, undefined, "thumbnail");
      const fullModel = buildSongDisplay(track, undefined, "original");
      const display = metaDisplay(wrapper);
      expect(display.ratingText).toBe(listModel.ratingText);
      expect(display.facetsText).toBe(listModel.facetsText);
      expect(display.facets).toEqual(listModel.facets);
      expect(display.rating).toEqual(listModel.rating);
      expect(display.cover).toBe(fullModel.cover);
      expect(display.coverCandidates).toEqual(fullModel.coverCandidates);
      expect(new Set(display.coverCandidates)).toEqual(new Set(listModel.coverCandidates));
      expect(display.coverCandidates[0]).toBe("track-original.jpg");
      expect(listModel.coverCandidates[0]).toBe("track-thumb.jpg");

      expect(wrapper.get('[data-field="rating"] .song-display-meta__value').text()).toBe(
        listModel.ratingText,
      );
      expect(wrapper.get('[data-field="facets"] .song-display-meta__value').text()).toBe(
        listModel.facetsText,
      );
      expect(fetchSongDetail).not.toHaveBeenCalled();
    } finally {
      wrapper.unmount();
    }
  });

  it("本地曲目缺失字段时仍保留横屏信息区并显示暂无", async () => {
    const track = createTrack("display-missing-local", {
      source: "local",
      path: "/music/no-meta.flac",
      artists: [{ name: "独立音乐人" }],
      album: undefined,
      cover: undefined,
      coverOriginal: undefined,
      rating: undefined,
      facets: undefined,
    });
    const baseline = window.matchMedia;
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: query.includes("max-height: 600px"),
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));
    const wrapper = mountPage();
    try {
      useMediaStore().track = track;
      await flushPromises();

      const meta = wrapper.findComponent(SongDisplayMeta);
      expect(meta.exists()).toBe(true);
      expect(metaDisplay(wrapper)).toMatchObject({
        coverCandidates: [],
        ratingText: SONG_DISPLAY_EMPTY_TEXT,
        facets: [],
        facetsText: SONG_DISPLAY_EMPTY_TEXT,
      });
      expect(metaDisplay(wrapper).cover).toBeUndefined();
      expect(wrapper.get('[data-field="rating"] .song-display-meta__value').text()).toBe(
        SONG_DISPLAY_EMPTY_TEXT,
      );
      expect(wrapper.get('[data-field="facets"] .song-display-meta__value').text()).toBe(
        SONG_DISPLAY_EMPTY_TEXT,
      );
      expect(meta.attributes("style") ?? "").not.toContain("display: none");
      const metaEl = meta.element as HTMLElement;
      const info = metaEl.parentElement?.parentElement?.parentElement;
      expect(info?.classList.contains("overflow-y-auto")).toBe(true);
      expect(info?.classList.contains("overflow-hidden")).toBe(false);
      expect(fetchSongDetail).not.toHaveBeenCalled();
    } finally {
      window.matchMedia = baseline;
      wrapper.unmount();
    }
  });

  it("在线曲目缺字段先显示加载占位，详情返回后同步更新文本与封面候选", async () => {
    const id = "display-async-patch";
    const track = createTrack(id, {
      rating: undefined,
      facets: undefined,
      coverOriginal: undefined,
    });
    const pending = deferred<Record<string, SongDetailResolution>>();
    vi.mocked(fetchSongDetail).mockReturnValueOnce(pending.promise);
    const wrapper = mountPage();
    try {
      useMediaStore().track = track;
      await nextTick();
      await flushPromises();
      expect(fetchSongDetail).toHaveBeenCalledTimes(1);
      expect(fetchSongDetail).toHaveBeenCalledWith([id]);
      expect(wrapper.get('[data-field="rating"] .song-display-meta__value').text()).toBe("…");
      expect(wrapper.get('[data-field="facets"] .song-display-meta__value').text()).toBe("…");

      const patch: SongDisplayPatch = {
        rating: { score: 8.6, max: 10 },
        facets: [{ key: "mood", label: "情绪", values: ["放松"] }],
        coverOriginal: "detail-original.jpg",
      };
      pending.resolve({ [id]: { patch } });
      await flushPromises();
      await nextTick();

      const expected = buildSongDisplay(track, patch, "original");
      const listExpected = buildSongDisplay(track, patch, "thumbnail");
      const display = metaDisplay(wrapper);
      expect(display.ratingText).toBe("8.6");
      expect(display.facetsText).toBe("情绪：放松");
      expect(display.coverCandidates).toEqual(expected.coverCandidates);
      expect(new Set(display.coverCandidates)).toEqual(new Set(listExpected.coverCandidates));
      expect(wrapper.get('[data-field="rating"] .song-display-meta__value').text()).toBe("8.6");
      expect(wrapper.get('[data-field="facets"] .song-display-meta__value').text()).toBe(
        "情绪：放松",
      );
      expect(wrapper.text()).not.toContain("…");
    } finally {
      wrapper.unmount();
    }
  });

  it("切换曲目后迟到的旧详情补丁不会覆盖当前曲目", async () => {
    const firstId = "display-stale-first";
    const secondId = "display-stale-second";
    const firstTrack = createTrack(firstId, { rating: undefined, facets: undefined });
    const secondTrack = createTrack(secondId, { rating: undefined, facets: undefined });
    const firstPending = deferred<Record<string, SongDetailResolution>>();
    const secondResolution: SongDetailResolution = {
      patch: {
        rating: { score: 7.4, max: 10 },
        facets: [{ key: "mood", label: "情绪", values: ["平静"] }],
      },
    };
    vi.mocked(fetchSongDetail).mockImplementation((ids) => {
      if (ids.includes(firstId)) return firstPending.promise;
      if (ids.includes(secondId)) return Promise.resolve({ [secondId]: secondResolution });
      return Promise.resolve({});
    });
    const wrapper = mountPage();
    try {
      useMediaStore().track = firstTrack;
      await nextTick();
      expect(fetchSongDetail).toHaveBeenCalledWith([firstId]);
      expect(wrapper.get('[data-field="rating"] .song-display-meta__value').text()).toBe("…");

      useMediaStore().track = secondTrack;
      await flushPromises();
      await nextTick();
      expect(metaDisplay(wrapper).ratingText).toBe("7.4");
      expect(metaDisplay(wrapper).facetsText).toBe("情绪：平静");
      expect(wrapper.get('[data-field="rating"] .song-display-meta__value').text()).toBe("7.4");

      firstPending.resolve({
        [firstId]: {
          patch: {
            rating: { score: 2.1, max: 10 },
            facets: [{ key: "mood", label: "情绪", values: ["躁动"] }],
            coverOriginal: "stale-first-original.jpg",
          },
        },
      });
      await flushPromises();
      await nextTick();

      const secondExpected = buildSongDisplay(secondTrack, secondResolution.patch, "original");
      const display = metaDisplay(wrapper);
      expect(display.ratingText).toBe("7.4");
      expect(display.facetsText).toBe("情绪：平静");
      expect(display.coverCandidates).toEqual(secondExpected.coverCandidates);
      expect(display.coverCandidates).not.toContain("stale-first-original.jpg");
      expect(wrapper.text()).not.toContain("躁动");

      useMediaStore().track = firstTrack;
      await flushPromises();
      expect(metaDisplay(wrapper).ratingText).toBe("2.1");
      expect(metaDisplay(wrapper).facetsText).toBe("情绪：躁动");
    } finally {
      wrapper.unmount();
    }
  });

  it("封面原图加载失败时保留兜底图，兜底图失效后回退内置占位", async () => {
    const track = createTrack("display-image-fallback");
    const wrapper = mountPage({ track, realCover: true });
    try {
      await flushPromises();
      const cover = wrapper.find('[data-player-cover="full"]');
      expect(cover.exists()).toBe(true);
      const primary = cover.get("img[data-cover-image]");
      const fallback = cover
        .findAll("img")
        .find((image) => image.attributes("data-cover-image") === undefined);
      expect(primary.attributes("src")).toBe("track-original.jpg");
      expect(fallback?.attributes("src")).toBe("track-thumb.jpg");

      await primary.trigger("error");
      await flushPromises();
      expect(cover.find("img[data-cover-image]").exists()).toBe(true);
      expect(fallback?.attributes("src")).toBe("track-thumb.jpg");

      await fallback?.trigger("error");
      await flushPromises();
      expect(cover.findAll("img").map((image) => image.attributes("src"))).toContain(
        defaultFallback,
      );
      expect(metaDisplay(wrapper).ratingText).toBe("9.2");
    } finally {
      wrapper.unmount();
    }
  });
});
