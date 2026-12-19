import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mount } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import { createI18n } from "vue-i18n";
import { defineComponent, h, nextTick, reactive } from "vue";
import type { AudioQuality, Track } from "@shared/types/player";
import { formatArtists, resolveTrackCover } from "@shared/utils/track";
import { useStatusStore } from "@/stores/status";
import { useMediaStore } from "@/stores/media";
import { useSettingsStore } from "@/stores/settings";

const mocks = vi.hoisted(() => ({
  can: vi.fn(),
  useFavorite: vi.fn(),
  useDownload: vi.fn(),
  togglePlay: vi.fn(),
  favoriteToggle: vi.fn(),
  enqueue: vi.fn(),
}));

vi.mock("@/platform/capabilities", () => ({ can: mocks.can }));
vi.mock("@/composables/useFavorite", () => ({ useFavorite: mocks.useFavorite }));
vi.mock("@/composables/useDownload", () => ({ useDownload: mocks.useDownload }));
vi.mock("@/core/player", () => ({ togglePlay: mocks.togglePlay }));
vi.mock("@/stores/settings", async () => {
  const { defineStore } = await import("pinia");
  return {
    useSettingsStore: defineStore("settings", {
      state: () => ({
        appearance: { showQualitySwitch: true },
        lyric: {
          lyricSourcePreference: "auto",
          lyricSourceOrder: [],
          lyricFormatOrder: [],
          smartPreferOnline: false,
          preferPluginLyric: false,
          detectBackgroundLyrics: false,
          cjkTransform: "none",
          autoGenerateWordByWord: false,
        },
        locale: "zh-CN",
        system: {
          download: { enabled: true },
          lyric: { enableOnlineTTMLLyric: true },
          localLyric: { enableLocalLyricOverride: true, repoDirs: [] },
        },
      }),
    }),
  };
});
vi.mock("@/components/player/FullPlayer/shared/QueuePanel.vue", async () => {
  const { defineComponent, h } = await import("vue");
  return {
    default: defineComponent({
      name: "QueuePanel",
      emits: ["close"],
      setup(_, { emit }) {
        return () =>
          h("div", {
            "data-queue-panel": "true",
            onClick: () => emit("close"),
          });
      },
    }),
  };
});

import CompactPlayerBar from "./CompactPlayerBar.vue";

const ButtonStub = defineComponent({
  name: "SButton",
  inheritAttrs: false,
  props: {
    size: { type: [Number, String], default: undefined },
    loading: { type: Boolean, default: false },
    disabled: { type: Boolean, default: false },
    title: { type: String, default: undefined },
  },
  setup(props, { attrs, slots }) {
    return () => {
      const {
        type: _type,
        variant: _variant,
        circle: _circle,
        ripple: _ripple,
        ...buttonAttrs
      } = attrs;
      return h(
        "button",
        {
          ...buttonAttrs,
          type: "button",
          title: props.title,
          disabled: props.disabled || props.loading,
          "data-size": String(props.size),
          "data-loading": props.loading ? "true" : "false",
        },
        props.loading
          ? [h("span", { "data-loading-indicator": "true" })]
          : (slots.icon?.() ?? slots.default?.()),
      );
    };
  },
});

const SwapStub = defineComponent({
  name: "SIconSwap",
  props: { active: { type: Boolean, default: false } },
  setup(props, { slots }) {
    return () =>
      h("span", { "data-swap": props.active ? "on" : "off" }, [
        props.active ? slots.on?.() : slots.off?.(),
      ]);
  },
});

const ImgStub = defineComponent({
  name: "SImg",
  props: { src: { type: String, default: "" } },
  setup(props) {
    return () => h("img", { src: props.src });
  },
});

const makeIcon = (name: string) =>
  defineComponent({
    name,
    inheritAttrs: false,
    setup(_, { attrs }) {
      return () => h("i", { ...attrs, "data-lucide": name });
    },
  });

const components = {
  SButton: ButtonStub,
  SIconSwap: SwapStub,
  SImg: ImgStub,
  IconLucidePause: makeIcon("IconLucidePause"),
  IconLucidePlay: makeIcon("IconLucidePlay"),
  IconLucideTextQuote: makeIcon("IconLucideTextQuote"),
};

const trackA: Track = {
  id: "a",
  source: "netease",
  title: "第一首",
  artists: [{ name: "甲" }, { name: "乙" }],
  duration: 180000,
  cover: "https://cover.test/a.jpg",
};
const qualityA: AudioQuality = {
  sampleRate: 44100,
  channels: 2,
  bitsPerSample: 16,
  bitRate: 320000,
  codec: "mp3",
};
const trackB: Track = {
  id: "b",
  source: "local",
  title: "第二首 本地",
  artists: [],
  duration: 180000,
  cover: "https://cover.test/b.jpg",
};
const favoriteState = reactive({ supported: true, liked: new Set<string>() });
const runtimeState = reactive({ canDownload: true });
const removedControls = [
  "[data-player-bar-favorite]",
  "[data-player-bar-download]",
  "[data-player-bar-queue]",
  "[data-player-bar-quality]",
  ".song-display-meta",
  '[data-lucide="IconLucideHeart"]',
  '[data-lucide="IconLucideDownload"]',
  '[data-lucide="IconLucideCircleCheck"]',
  '[data-lucide="IconLucideListMusic"]',
];

let pinia: ReturnType<typeof createPinia>;
let status: ReturnType<typeof useStatusStore>;
let media: ReturnType<typeof useMediaStore>;
let settings: ReturnType<typeof useSettingsStore>;
let wrapper: ReturnType<typeof mount> | undefined;

/** 准备首曲及其歌词、播放进度状态 */
const prepareTrack = (): void => {
  media.setTrack(trackA, { quality: qualityA, externalLyrics: [] });
  media.setLyric(
    { source: "embedded", format: "lrc" },
    { content: "[00:00.00]第一句\n[00:01.00]第二句", format: "lrc" },
  );
  status.state = "playing";
  status.position = 45000;
  status.duration = 120000;
  status.showLyric = true;
};

/** 挂载主页底栏并等待全局投影生效 */
const mountBar = async () => {
  const i18n = createI18n({
    legacy: false,
    locale: "zh-CN",
    messages: { "zh-CN": { playlist: { title: "播放队列", unknownArtist: "未知歌手" } } },
    missingWarn: false,
    fallbackWarn: false,
  });
  wrapper = mount(CompactPlayerBar, { global: { plugins: [pinia, i18n], components } });
  await nextTick();
  return wrapper;
};

/** 断言主页底栏不存在已移除的入口和占位标签 */
const expectRemovedControlsAbsent = (bar: ReturnType<typeof mount>): void => {
  for (const selector of removedControls) expect(bar.find(selector).exists(), selector).toBe(false);
  expect(bar.text()).not.toMatch(/收藏|下载|音质|队列|评分|分面/);
};

beforeEach(() => {
  vi.clearAllMocks();
  favoriteState.supported = true;
  favoriteState.liked.clear();
  runtimeState.canDownload = true;
  sessionStorage.clear();
  mocks.can.mockImplementation(
    (capability: string) => capability === "download" && runtimeState.canDownload,
  );
  mocks.useFavorite.mockImplementation(() => ({
    isSupported: (track: Track | null) => track !== null && favoriteState.supported,
    isLiked: (track: Track | null) => track !== null && favoriteState.liked.has(track.id),
    toggle: mocks.favoriteToggle,
  }));
  mocks.favoriteToggle.mockResolvedValue(undefined);
  mocks.useDownload.mockReturnValue({ enqueue: mocks.enqueue });
  mocks.enqueue.mockResolvedValue(true);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  Object.assign(window, { api: { nowPlaying: { update: vi.fn() } } });
  pinia = createPinia();
  setActivePinia(pinia);
  status = useStatusStore();
  media = useMediaStore();
  settings = useSettingsStore();
});

afterEach(() => {
  wrapper?.unmount();
  wrapper = undefined;
  vi.restoreAllMocks();
});

describe("主页底部紧凑播放栏", () => {
  it("无当前曲时保留占位、进度和禁用的播放与歌词按钮，不渲染已移除入口", async () => {
    const bar = await mountBar();

    expect(bar.find('[data-player-cover="bar"]').exists()).toBe(true);
    expect(bar.text()).toContain("暂无可播放歌曲");
    expect(bar.find('input[type="range"]').exists()).toBe(false);
    expect(bar.findAll("[data-player-bar-actions] > *")).toHaveLength(1);
    expectRemovedControlsAbsent(bar);

    const progress = bar.find("[data-player-bar-progress]");
    expect(progress.attributes("aria-hidden")).toBe("true");
    expect((progress.element.firstElementChild as HTMLElement).style.width).toBe("0%");

    const toggle = bar.find("[data-player-bar-toggle]");
    expect(toggle.attributes("disabled")).toBe("");
    expect(toggle.attributes("title")).toBe("暂无可播放歌曲");
    expect(toggle.attributes("aria-label")).toBe("暂无可播放歌曲");
    expect(toggle.attributes("aria-pressed")).toBe("false");
    expect(toggle.attributes("data-size")).toBe("36");

    const lyric = bar.find("[data-player-bar-lyric]");
    expect(lyric.attributes("disabled")).toBe("");
    expect(lyric.attributes("title")).toBe("暂无可播放歌曲");
    expect(lyric.attributes("aria-label")).toBe("歌词：暂无可播放歌曲");
    expect(lyric.attributes("aria-pressed")).toBe("false");
    expect(status.outerQueueOpen).toBe(false);
    expect(bar.find("[data-queue-panel]").exists()).toBe(false);
  });

  it("完整曲目只显示曲名、歌手、封面、进度、播放和歌词入口，不显示收藏下载队列音质", async () => {
    prepareTrack();
    const bar = await mountBar();
    const artistText = formatArtists(trackA.artists);

    expect(bar.text()).toContain(trackA.title);
    expect(bar.text()).toContain(artistText);
    expect(bar.text()).not.toContain("评分");
    expect(bar.text()).not.toContain("分面");
    expect(bar.find('[data-player-cover="bar"] img').attributes("src")).toBe(
      resolveTrackCover(trackA),
    );
    expect(bar.findAll("[data-player-bar-actions] > *")).toHaveLength(1);
    expectRemovedControlsAbsent(bar);

    const toggle = bar.find("[data-player-bar-toggle]");
    expect(toggle.attributes("disabled")).toBeUndefined();
    expect(toggle.attributes("title")).toBe("暂停");
    expect(toggle.attributes("aria-pressed")).toBe("true");
    expect(toggle.find('[data-swap="on"]').exists()).toBe(true);

    const lyric = bar.find("[data-player-bar-lyric]");
    expect(lyric.attributes("disabled")).toBeUndefined();
    expect(lyric.attributes("title")).toBe("隐藏全屏歌词");
    expect(lyric.attributes("aria-pressed")).toBe("true");
    expect(lyric.find('[data-lucide="IconLucideTextQuote"]').exists()).toBe(true);
    expect(
      (bar.find("[data-player-bar-progress]").element.firstElementChild as HTMLElement).style.width,
    ).toBe("37.5%");
  });

  it("播放与歌词操作继续生效，已移除入口不会分发动作", async () => {
    prepareTrack();
    const bar = await mountBar();

    await bar.find("[data-player-bar-toggle]").trigger("click");
    expect(mocks.togglePlay).toHaveBeenCalledTimes(1);

    const lyric = bar.find("[data-player-bar-lyric]");
    await lyric.trigger("click");
    await nextTick();
    expect(status.showLyric).toBe(false);
    expect(lyric.attributes("aria-pressed")).toBe("false");
    expect(lyric.attributes("title")).toBe("显示全屏歌词");

    expect(mocks.favoriteToggle).not.toHaveBeenCalled();
    expect(mocks.enqueue).not.toHaveBeenCalled();
    expect(status.outerQueueOpen).toBe(false);
    expectRemovedControlsAbsent(bar);

    status.outerQueueOpen = true;
    await nextTick();
    const panel = bar.find("[data-queue-panel]");
    expect(panel.exists()).toBe(true);
    expectRemovedControlsAbsent(bar);

    await panel.trigger("click");
    await nextTick();
    expect(status.outerQueueOpen).toBe(false);
    expect(bar.find("[data-queue-panel]").exists()).toBe(false);
  });

  it("切歌后重算曲名、歌手、封面和播放状态，不因不支持下载或收藏而新增按钮", async () => {
    prepareTrack();
    const bar = await mountBar();

    favoriteState.supported = false;
    runtimeState.canDownload = false;
    settings.system.download.enabled = false;
    status.state = "paused";
    media.setTrack(trackB);
    status.trackLoading = true;
    await nextTick();

    expect(bar.text()).toContain(trackB.title);
    expect(bar.text()).toContain("未知歌手");
    expect(bar.text()).not.toContain(trackA.title);
    expect(bar.find('[data-player-cover="bar"] img').attributes("src")).toBe(
      resolveTrackCover(trackB),
    );
    const toggle = bar.find("[data-player-bar-toggle]");
    expect(toggle.attributes("disabled")).toBe("");
    expect(toggle.attributes("title")).toBe("加载中，请稍候");
    expect(toggle.attributes("data-loading")).toBe("true");
    expectRemovedControlsAbsent(bar);

    status.trackLoading = false;
    await nextTick();
    expect(toggle.attributes("disabled")).toBeUndefined();
    expect(toggle.attributes("title")).toBe("播放");
    expect(toggle.attributes("data-loading")).toBe("false");
    expect(toggle.find('[data-swap="off"]').exists()).toBe(true);
    expectRemovedControlsAbsent(bar);
  });
});
