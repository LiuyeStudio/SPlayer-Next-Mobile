import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import { createI18n } from "vue-i18n";
import { defineComponent, h, nextTick, reactive } from "vue";
import type { AudioQuality, Track } from "@shared/types/player";
import type { DownloadTask } from "@shared/types/download";
import { formatArtists, resolveTrackCover } from "@shared/utils/track";
import { getQualityLabel } from "@/utils/quality";
import { useStatusStore } from "@/stores/status";
import { useMediaStore } from "@/stores/media";
import { useDownloadStore } from "@/stores/download";
import { useSettingsStore } from "@/stores/settings";

const mocks = vi.hoisted(() => ({
  can: vi.fn(),
  useFavorite: vi.fn(),
  useDownload: vi.fn(),
  togglePlay: vi.fn(),
  favoriteToggle: vi.fn(),
  enqueue: vi.fn(),
  toastInfo: vi.fn(),
  toastError: vi.fn(),
}));

vi.mock("@/platform/capabilities", () => ({ can: mocks.can }));
vi.mock("@/composables/useFavorite", () => ({ useFavorite: mocks.useFavorite }));
vi.mock("@/composables/useDownload", () => ({ useDownload: mocks.useDownload }));
vi.mock("@/core/player", () => ({ togglePlay: mocks.togglePlay }));
vi.mock("@/composables/useToast", () => ({
  toast: {
    info: mocks.toastInfo,
    error: mocks.toastError,
    success: vi.fn(),
    warning: vi.fn(),
  },
}));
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
        return () => h("div", { "data-queue-panel": "true", onClick: () => emit("close") });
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

/** 创建保留传入 class 与 data 属性的图标桩，便于核对按钮内部真实图标 */
const makeIcon = (name: string) =>
  defineComponent({
    name,
    inheritAttrs: false,
    setup(_, { attrs }) {
      return () => h("i", { ...attrs, "data-lucide": name });
    },
  });

const iconNames = [
  "IconLucidePause",
  "IconLucidePlay",
  "IconLucideListMusic",
  "IconLucideHeart",
  "IconLucideCircleCheck",
  "IconLucideDownload",
  "IconLucideTextQuote",
];
const components = Object.fromEntries([
  ["SButton", ButtonStub],
  ["SIconSwap", SwapStub],
  ["SImg", ImgStub],
  ...iconNames.map((name) => [name, makeIcon(name)]),
]);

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

const favoriteState = reactive({
  supported: true,
  liked: new Set<string>(),
});
const runtimeState = reactive({ canDownload: true });

const makeTask = (track: Track, status: DownloadTask["status"]): DownloadTask => ({
  taskId: `task-${track.id}-${status}`,
  status,
  track,
  qualityLevel: "lq",
  received: 0,
  total: 1,
  createdAt: 1,
  ...(status === "done" ? { filePath: "C:/Downloads/a.mp3" } : {}),
});

let pinia: ReturnType<typeof createPinia>;
let status: ReturnType<typeof useStatusStore>;
let media: ReturnType<typeof useMediaStore>;
let downloads: ReturnType<typeof useDownloadStore>;
let settings: ReturnType<typeof useSettingsStore>;
let wrapper: ReturnType<typeof mount> | undefined;

const setLyric = (): void => {
  media.setLyric(
    { source: "embedded", format: "lrc" },
    { content: "[00:00.00]第一句\n[00:01.00]第二句", format: "lrc" },
  );
};

const prepareTrack = (): void => {
  media.setTrack(trackA, { quality: qualityA, externalLyrics: [] });
  setLyric();
  status.state = "playing";
  status.position = 45000;
  status.duration = 120000;
  status.showLyric = true;
  favoriteState.liked.add("a");
};

const mountBar = async () => {
  const i18n = createI18n({
    legacy: false,
    locale: "zh-CN",
    messages: {
      "zh-CN": { playlist: { title: "播放队列", unknownArtist: "未知歌手" } },
    },
    missingWarn: false,
    fallbackWarn: false,
  });
  wrapper = mount(CompactPlayerBar, {
    global: { plugins: [pinia, i18n], components },
  });
  await nextTick();
  return wrapper;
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
  downloads = useDownloadStore();
  settings = useSettingsStore();
});

afterEach(() => {
  wrapper?.unmount();
  wrapper = undefined;
  vi.restoreAllMocks();
});

describe("音乐库底部紧凑播放栏", () => {
  it("没有当前曲时仍渲染封面占位、进度和各操作，禁用原因可读", async () => {
    const bar = await mountBar();
    const actions = bar.find("[data-player-bar-actions]");

    expect(bar.find('[data-player-cover="bar"]').exists()).toBe(true);
    expect(bar.findAll("[data-player-bar-actions] > *")).toHaveLength(4);
    expect(bar.text()).toContain("暂无可播放歌曲");
    expect(bar.find('input[type="range"]').exists()).toBe(false);

    const progress = bar.find("[data-player-bar-progress]");
    expect(progress.attributes("aria-hidden")).toBe("true");
    expect(progress.attributes("class")).toContain("w-full");
    expect((progress.element.firstElementChild as HTMLElement).style.width).toBe("0%");

    const toggle = bar.find("[data-player-bar-toggle]");
    expect(toggle.attributes("disabled")).toBe("");
    expect(toggle.attributes("title")).toBe("暂无可播放歌曲");
    expect(toggle.attributes("aria-label")).toBe("暂无可播放歌曲");
    expect(toggle.attributes("aria-pressed")).toBe("false");
    expect(toggle.attributes("data-size")).toBe("36");
    expect(toggle.find('[data-swap="off"]').exists()).toBe(true);

    const queue = bar.find("[data-player-bar-queue]");
    expect(queue.attributes("disabled")).toBeUndefined();
    expect(queue.attributes("title")).toBe("播放队列");
    expect(queue.attributes("aria-label")).toBe("播放队列");
    expect(queue.attributes("aria-expanded")).toBe("false");

    const favorite = bar.find("[data-player-bar-favorite]");
    expect(favorite.attributes("disabled")).toBe("");
    expect(favorite.attributes("title")).toBe("暂无可播放歌曲");
    expect(favorite.attributes("aria-label")).toBe("收藏：暂无可播放歌曲");
    expect(favorite.attributes("aria-pressed")).toBe("false");
    expect(favorite.attributes("data-size")).toBe("28");

    const download = bar.find("[data-player-bar-download]");
    expect(download.attributes("disabled")).toBe("");
    expect(download.attributes("title")).toBe("暂无可播放歌曲");
    expect(download.attributes("aria-label")).toBe("下载：暂无可播放歌曲");
    expect(download.attributes("aria-busy")).toBe("false");

    const lyric = bar.find("[data-player-bar-lyric]");
    expect(lyric.attributes("disabled")).toBe("");
    expect(lyric.attributes("title")).toBe("暂无可播放歌曲");
    expect(lyric.attributes("aria-label")).toBe("歌词：暂无可播放歌曲");
    expect(lyric.attributes("aria-pressed")).toBe("false");

    const quality = bar.find("[data-player-bar-quality]");
    expect(quality.text()).toBe("音质暂无");
    expect(quality.attributes("aria-disabled")).toBe("true");
    expect(quality.attributes("title")).toBe("暂无可播放歌曲");
    expect(quality.attributes("aria-label")).toBe("音质：暂无可播放歌曲");
    expect(actions.findAll("button")).toHaveLength(3);
  });

  it("完整曲目时从全局投影展示封面、歌手、进度、收藏、下载、歌词与音质", async () => {
    prepareTrack();
    const bar = await mountBar();
    const artistText = formatArtists(trackA.artists);

    expect(bar.find(`button[title="${trackA.title}"]`).exists(), "曲名应保留完整悬浮文本").toBe(
      true,
    );
    expect(bar.text()).toContain(trackA.title);
    expect(bar.text()).toContain(artistText);
    expect(bar.find(`button[title="${artistText}"]`).exists()).toBe(true);
    expect(bar.find('[data-player-cover="bar"] img').attributes("src")).toBe(
      resolveTrackCover(trackA),
    );

    const toggle = bar.find("[data-player-bar-toggle]");
    expect(toggle.attributes("disabled")).toBeUndefined();
    expect(toggle.attributes("title")).toBe("暂停");
    expect(toggle.attributes("aria-label")).toBe("暂停");
    expect(toggle.attributes("aria-pressed")).toBe("true");
    expect(toggle.attributes("data-size")).toBe("36");
    expect(toggle.attributes("data-loading")).toBe("false");
    expect(toggle.find('[data-swap="on"]').exists()).toBe(true);

    const favorite = bar.find("[data-player-bar-favorite]");
    expect(favorite.attributes("disabled")).toBeUndefined();
    expect(favorite.attributes("title")).toBe("取消收藏");
    expect(favorite.attributes("aria-label")).toBe("取消收藏");
    expect(favorite.attributes("aria-pressed")).toBe("true");
    expect(favorite.attributes("data-size")).toBe("28");
    expect(favorite.find('[data-lucide="IconLucideHeart"].fill-current').exists()).toBe(true);

    const download = bar.find("[data-player-bar-download]");
    expect(download.attributes("disabled")).toBeUndefined();
    expect(download.attributes("title")).toBe("下载当前歌曲");
    expect(download.attributes("aria-label")).toBe("下载当前歌曲");
    expect(download.attributes("data-size")).toBe("28");
    expect(download.attributes("data-loading")).toBe("false");
    expect(download.find('[data-lucide="IconLucideDownload"]').exists()).toBe(true);
    expect(download.find('[data-lucide="IconLucideCircleCheck"]').exists()).toBe(false);

    const lyric = bar.find("[data-player-bar-lyric]");
    expect(lyric.attributes("disabled")).toBeUndefined();
    expect(lyric.attributes("title")).toBe("隐藏全屏歌词");
    expect(lyric.attributes("aria-label")).toBe("隐藏全屏歌词");
    expect(lyric.attributes("aria-pressed")).toBe("true");
    expect(lyric.attributes("data-size")).toBe("28");
    expect(lyric.find('[data-lucide="IconLucideTextQuote"]').exists()).toBe(true);

    const quality = bar.find("[data-player-bar-quality]");
    expect(quality.text()).toBe(getQualityLabel(qualityA));
    expect(quality.attributes("title")).toBe(`音质：${getQualityLabel(qualityA)}`);
    expect(quality.attributes("aria-label")).toBe(`音质：${getQualityLabel(qualityA)}`);
    expect(quality.attributes("aria-disabled")).toBeUndefined();
    expect(quality.attributes("class")).toContain("bg-primary/12");

    const progress = bar.find("[data-player-bar-progress]");
    expect(progress.attributes("aria-hidden")).toBe("true");
    expect((progress.element.firstElementChild as HTMLElement).style.width).toBe("37.5%");
    expect(bar.findAll("[data-player-bar-actions] > *")).toHaveLength(4);
  });

  it("点击播放、收藏、下载、歌词和队列入口会分发对应动作", async () => {
    prepareTrack();
    const bar = await mountBar();

    await bar.find("[data-player-bar-toggle]").trigger("click");
    expect(mocks.togglePlay).toHaveBeenCalledTimes(1);

    await bar.find("[data-player-bar-favorite]").trigger("click");
    await flushPromises();
    expect(mocks.favoriteToggle).toHaveBeenCalledTimes(1);
    expect(mocks.favoriteToggle).toHaveBeenCalledWith(trackA);

    await bar.find("[data-player-bar-download]").trigger("click");
    await flushPromises();
    expect(mocks.enqueue).toHaveBeenCalledTimes(1);
    expect(mocks.enqueue).toHaveBeenCalledWith(trackA);

    const lyric = bar.find("[data-player-bar-lyric]");
    await lyric.trigger("click");
    await nextTick();
    expect(status.showLyric).toBe(false);
    expect(lyric.attributes("aria-pressed")).toBe("false");
    expect(lyric.attributes("title")).toBe("显示全屏歌词");
    expect(lyric.attributes("disabled")).toBeUndefined();

    const queue = bar.find("[data-player-bar-queue]");
    await queue.trigger("click");
    await nextTick();
    expect(status.outerQueueOpen).toBe(true);
    expect(queue.attributes("aria-expanded")).toBe("true");
    const panel = bar.find("[data-queue-panel]");
    expect(panel.exists()).toBe(true);

    await panel.trigger("click");
    await nextTick();
    expect(status.outerQueueOpen).toBe(false);
    expect(bar.find("[data-queue-panel]").exists()).toBe(false);
    expect(queue.attributes("aria-expanded")).toBe("false");
  });

  it("切歌后图片、标题、歌手与各控件立即重算，不沿用上一曲状态", async () => {
    prepareTrack();
    const bar = await mountBar();
    expect(bar.find("[data-player-bar-favorite]").attributes("title")).toBe("取消收藏");

    favoriteState.supported = false;
    status.state = "paused";
    media.setTrack(trackB);
    await nextTick();

    expect(bar.text()).toContain(trackB.title);
    expect(bar.text()).toContain("未知歌手");
    expect(bar.text()).not.toContain(trackA.title);
    expect(bar.find('[data-player-cover="bar"] img').attributes("src")).toBe(
      resolveTrackCover(trackB),
    );
    const toggle = bar.find("[data-player-bar-toggle]");
    expect(toggle.attributes("title")).toBe("播放");
    expect(toggle.attributes("aria-pressed")).toBe("false");
    expect(toggle.find('[data-swap="off"]').exists()).toBe(true);

    const favorite = bar.find("[data-player-bar-favorite]");
    expect(favorite.attributes("disabled")).toBe("");
    expect(favorite.attributes("title")).toBe("当前歌曲不支持收藏");
    expect(favorite.attributes("aria-label")).toBe("收藏：当前歌曲不支持收藏");
    expect(favorite.attributes("aria-pressed")).toBe("false");
    expect(favorite.find(".fill-current").exists()).toBe(false);

    const download = bar.find("[data-player-bar-download]");
    expect(download.attributes("disabled")).toBe("");
    expect(download.attributes("title")).toBe("当前歌曲不支持下载");
    expect(download.attributes("aria-label")).toBe("下载：当前歌曲不支持下载");

    const quality = bar.find("[data-player-bar-quality]");
    expect(quality.text()).toBe("音质暂无");
    expect(quality.attributes("aria-disabled")).toBe("true");
    expect(quality.attributes("title")).toBe("暂未获取音质");
    expect(quality.attributes("aria-label")).toBe("音质：暂未获取音质");
    expect(quality.attributes("class")).toContain("text-on-surface-variant");

    let lyric = bar.find("[data-player-bar-lyric]");
    expect(lyric.attributes("disabled")).toBe("");
    expect(lyric.attributes("title")).toBe("歌词加载中");
    expect(lyric.attributes("aria-label")).toBe("歌词：歌词加载中");
    expect(lyric.attributes("aria-pressed")).toBe("false");
    expect(lyric.attributes("data-loading")).toBe("true");
    expect(lyric.find("[data-loading-indicator]").exists()).toBe(true);
    expect(lyric.find('[data-lucide="IconLucideTextQuote"]').exists()).toBe(false);

    media.setLyric(null, null);
    favoriteState.supported = true;
    await nextTick();
    lyric = bar.find("[data-player-bar-lyric]");
    expect(lyric.attributes("disabled")).toBe("");
    expect(lyric.attributes("title")).toBe("暂无歌词");
    expect(lyric.attributes("aria-label")).toBe("歌词：暂无歌词");
    expect(lyric.attributes("data-loading")).toBe("false");
    expect(favorite.attributes("disabled")).toBeUndefined();
    expect(favorite.attributes("title")).toBe("收藏");
    expect(favorite.attributes("aria-pressed")).toBe("false");
  });

  it("全局加载期间锁定相关操作并在结束后恢复，不隐藏任何控件", async () => {
    prepareTrack();
    status.trackLoading = true;
    const bar = await mountBar();

    const toggle = bar.find("[data-player-bar-toggle]");
    expect(toggle.attributes("disabled")).toBe("");
    expect(toggle.attributes("title")).toBe("加载中，请稍候");
    expect(toggle.attributes("aria-label")).toBe("加载中，请稍候");
    expect(toggle.attributes("data-loading")).toBe("true");
    expect(toggle.find("[data-loading-indicator]").exists()).toBe(true);
    expect(toggle.find("[data-swap]").exists()).toBe(false);

    const favorite = bar.find("[data-player-bar-favorite]");
    expect(favorite.attributes("disabled")).toBe("");
    expect(favorite.attributes("title")).toBe("加载中，请稍候");
    expect(favorite.attributes("aria-label")).toBe("收藏：加载中，请稍候");

    const download = bar.find("[data-player-bar-download]");
    expect(download.attributes("disabled")).toBe("");
    expect(download.attributes("title")).toBe("加载中，请稍候");
    expect(download.attributes("aria-label")).toBe("下载：加载中，请稍候");
    expect(download.attributes("data-loading")).toBe("false");
    expect(download.find('[data-lucide="IconLucideDownload"]').exists()).toBe(true);

    const lyric = bar.find("[data-player-bar-lyric]");
    expect(lyric.attributes("disabled")).toBeUndefined();
    expect(lyric.attributes("title")).toBe("隐藏全屏歌词");
    expect(lyric.attributes("aria-pressed")).toBe("true");
    expect(bar.find("[data-player-bar-quality]").attributes("aria-disabled")).toBeUndefined();

    status.trackLoading = false;
    await nextTick();

    expect(toggle.attributes("disabled")).toBeUndefined();
    expect(toggle.attributes("title")).toBe("暂停");
    expect(toggle.attributes("data-loading")).toBe("false");
    expect(toggle.find('[data-swap="on"]').exists()).toBe(true);
    expect(favorite.attributes("disabled")).toBeUndefined();
    expect(favorite.attributes("title")).toBe("取消收藏");
    expect(download.attributes("disabled")).toBeUndefined();
    expect(download.attributes("title")).toBe("下载当前歌曲");
  });

  it("已下载和处理中任务都保留按钮与状态说明，处理中显示加载反馈", async () => {
    media.track = trackA;
    downloads.historyTasks = [makeTask(trackA, "done")];
    const bar = await mountBar();
    let download = bar.find("[data-player-bar-download]");

    expect(download.attributes("disabled")).toBe("");
    expect(download.attributes("title")).toBe("当前歌曲已下载");
    expect(download.attributes("aria-label")).toBe("下载：当前歌曲已下载");
    expect(download.attributes("data-loading")).toBe("false");
    expect(download.find('[data-lucide="IconLucideCircleCheck"]').exists()).toBe(true);
    expect(download.find('[data-lucide="IconLucideDownload"]').exists()).toBe(false);

    downloads.historyTasks = [];
    downloads.activeTasks = [makeTask(trackA, "downloading")];
    await nextTick();
    download = bar.find("[data-player-bar-download]");

    expect(download.attributes("disabled")).toBe("");
    expect(download.attributes("title")).toBe("当前歌曲正在下载中");
    expect(download.attributes("aria-label")).toBe("下载：当前歌曲正在下载中");
    expect(download.attributes("aria-busy")).toBe("true");
    expect(download.attributes("data-loading")).toBe("true");
    expect(download.find("[data-loading-indicator]").exists()).toBe(true);
    expect(download.find('[data-lucide="IconLucideDownload"]').exists()).toBe(false);
    expect(download.find('[data-lucide="IconLucideCircleCheck"]').exists()).toBe(false);

    await download.trigger("click");
    await flushPromises();
    expect(mocks.enqueue).not.toHaveBeenCalled();

    downloads.activeTasks = [];
    await nextTick();
    download = bar.find("[data-player-bar-download]");
    expect(download.attributes("disabled")).toBeUndefined();
    expect(download.attributes("title")).toBe("下载当前歌曲");
    expect(download.attributes("data-loading")).toBe("false");
    expect(download.find('[data-lucide="IconLucideDownload"]').exists()).toBe(true);
  });

  it("下载能力关闭或设置关闭时保留按钮并给出具体原因", async () => {
    media.track = trackA;
    settings.system.download.enabled = false;
    const bar = await mountBar();
    let download = bar.find("[data-player-bar-download]");

    expect(download.attributes("disabled")).toBe("");
    expect(download.attributes("title")).toBe("当前歌曲不支持下载");
    expect(download.attributes("aria-label")).toBe("下载：当前歌曲不支持下载");

    settings.system.download.enabled = true;
    runtimeState.canDownload = false;
    await nextTick();
    download = bar.find("[data-player-bar-download]");
    expect(download.attributes("disabled")).toBe("");
    expect(download.attributes("title")).toBe("当前歌曲不支持下载");

    runtimeState.canDownload = true;
    await nextTick();
    download = bar.find("[data-player-bar-download]");
    expect(download.attributes("disabled")).toBeUndefined();
    expect(download.attributes("title")).toBe("下载当前歌曲");
  });
});
