import { nextTick } from "vue";
import { createPinia, setActivePinia } from "pinia";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Track } from "@shared/types/player";
import type { LyricData } from "@shared/types/lyrics";
import type { NativeOverlayLine, NativeOverlayStyle } from "./plugins/lyricOverlay";

const native = vi.hoisted(() => ({
  setLines: vi.fn(),
  setStyle: vi.fn(),
  setPlayback: vi.fn(),
  visibility: null as ((open: boolean) => void) | null,
}));

vi.mock("./plugins/lyricOverlay", () => ({
  lyricOverlayPlugin: {
    setLines: native.setLines,
    setStyle: native.setStyle,
    setPlayback: native.setPlayback,
  },
}));

vi.mock("./adapters/desktop-lyric", () => ({
  getDesktopLyricOpen: vi.fn(() => true),
  isDesktopLyricOpen: vi.fn(async () => true),
  onDesktopLyricVisibilityChange: vi.fn((callback: (open: boolean) => void) => {
    native.visibility = callback;
    return () => {};
  }),
}));

vi.mock("@/services/lyric/loader", () => ({
  watchLyricPreference: vi.fn(),
}));

vi.mock("@/i18n", () => ({
  default: { global: { t: (key: string) => key } },
}));

const noop = (): void => {};
const mockWindowApi = {
  desktopLyric: {
    onConfigChange: vi.fn(() => noop),
  },
  dynamicIsland: {
    onConfigChange: vi.fn(() => noop),
  },
  window: {
    onDesktopLyricVisibilityChange: vi.fn(() => noop),
    onDynamicIslandVisibilityChange: vi.fn(() => noop),
    onTaskbarLyricVisibilityChange: vi.fn(() => noop),
    isDesktopLyricOpen: vi.fn(async () => false),
    isDynamicIslandOpen: vi.fn(async () => false),
    isTaskbarLyricOpen: vi.fn(async () => false),
  },
  nowPlaying: {
    update: vi.fn(),
  },
};

const source: NonNullable<LyricData> = { source: "external", format: "lrc" };
const content = "[00:01.00]First line\n[00:04.00]Second line\n[00:08.00]Third line";
const firstTranslation = "[00:01.00]第一行译文\n[00:04.00]第二行译文\n[00:08.00]第三行译文";
const replacementTranslation =
  "[00:01.00]替换后的第一行\n[00:04.00]替换后的第二行\n[00:08.00]替换后的第三行";

/** 构造唯一身份的测试曲目 */
const createTrack = (id: string): Track => ({
  id,
  source: "netease",
  title: "译文同步测试",
  artists: [{ id: "artist-1", name: "测试歌手" }],
  duration: 180_000,
});

/** 取最近一次下发的原生歌词 */
const lastLinesPayload = (): { title: string; artist: string; lines: NativeOverlayLine[] } =>
  native.setLines.mock.calls.at(-1)?.[0] as {
    title: string;
    artist: string;
    lines: NativeOverlayLine[];
  };

/** 取最近一次下发的原生样式 */
const lastStylePayload = (): NativeOverlayStyle =>
  native.setStyle.mock.calls.at(-1)?.[0] as NativeOverlayStyle;

describe("Android 桌面歌词同步", () => {
  let installedStyle: NativeOverlayStyle;
  let sequence = 0;

  beforeAll(async () => {
    // @ts-expect-error 测试只提供同步器初始化所需的接口
    window.api = mockWindowApi;
    localStorage.clear();
    sessionStorage.clear();
    setActivePinia(createPinia());
    const { installDesktopLyricSync } = await import("./desktop-lyric-sync");
    await installDesktopLyricSync();
    installedStyle = lastStylePayload();
  });

  afterAll(() => {
    native.visibility?.(false);
  });

  beforeEach(async () => {
    const [{ useMediaStore }, { useSettingsStore }, { useStatusStore }] = await Promise.all([
      import("@/stores/media"),
      import("@/stores/settings"),
      import("@/stores/status"),
    ]);
    const media = useMediaStore();
    const settings = useSettingsStore();
    const status = useStatusStore();
    status.lyricOffsetMs = 0;
    settings.system.desktopLyric.showTranslation = true;
    settings.system.desktopLyric.orientation = "horizontal";
    media.setTrack(createTrack(`idle-${sequence++}`));
    await nextTick();
    // 等样式合并窗口把上一测例复位产生的 setStyle 刷掉
    await new Promise((resolve) => setTimeout(resolve, 150));
    native.setLines.mockClear();
    native.setStyle.mockClear();
    native.setPlayback.mockClear();
  });

  it("默认横排开启译文，无译文首推后相同内容不重复过桥", async () => {
    expect(installedStyle.vertical).toBe(false);
    expect(installedStyle.showTranslation).toBe(true);
    expect(installedStyle.doubleLine).toBe(true);

    const { useMediaStore } = await import("@/stores/media");
    const media = useMediaStore();
    media.setTrack(createTrack("initial-lines"));
    media.setLyric(source, { content });
    await nextTick();

    expect(native.setLines).toHaveBeenCalledTimes(1);
    const payload = lastLinesPayload();
    expect(payload).toMatchObject({ title: "译文同步测试", artist: "测试歌手" });
    expect(payload.lines.map((line) => line.text)).toEqual([
      "First line",
      "Second line",
      "Third line",
    ]);
    expect(payload.lines.map((line) => line.translation)).toEqual(["", "", ""]);
    expect(payload.lines[0].start).toBe(1_000);

    media.setLyric(source, { content });
    await nextTick();
    expect(native.setLines).toHaveBeenCalledTimes(1);
  });

  it("译文晚到和同原文的译文替换都会重推", async () => {
    const { useMediaStore } = await import("@/stores/media");
    const media = useMediaStore();
    media.setTrack(createTrack("late-translation"));
    media.setLyric(source, { content });
    await nextTick();
    const initial = lastLinesPayload();
    expect(native.setLines).toHaveBeenCalledTimes(1);
    expect(initial.lines.map((line) => line.translation)).toEqual(["", "", ""]);

    media.setLyric(source, {
      content,
      translation: firstTranslation,
      translationFormat: "lrc",
    });
    await nextTick();
    expect(native.setLines).toHaveBeenCalledTimes(2);
    const translated = lastLinesPayload();
    expect(translated.lines.map((line) => line.text)).toEqual(
      initial.lines.map((line) => line.text),
    );
    expect(translated.lines.map((line) => line.translation)).toEqual([
      "第一行译文",
      "第二行译文",
      "第三行译文",
    ]);
    expect(translated.lines.map(({ start, end }) => ({ start, end }))).toEqual(
      initial.lines.map(({ start, end }) => ({ start, end })),
    );

    media.setLyric(source, {
      content,
      translation: firstTranslation,
      translationFormat: "lrc",
    });
    await nextTick();
    expect(native.setLines).toHaveBeenCalledTimes(2);

    media.setLyric(source, {
      content,
      translation: replacementTranslation,
      translationFormat: "lrc",
    });
    await nextTick();
    expect(native.setLines).toHaveBeenCalledTimes(3);
    expect(lastLinesPayload().lines.map((line) => line.translation)).toEqual([
      "替换后的第一行",
      "替换后的第二行",
      "替换后的第三行",
    ]);
  });

  it("歌词偏移变化会平移全部时间，重复设置不重复推送", async () => {
    const [{ useMediaStore }, { useStatusStore }] = await Promise.all([
      import("@/stores/media"),
      import("@/stores/status"),
    ]);
    const media = useMediaStore();
    const status = useStatusStore();
    media.setTrack(createTrack("lyric-offset"));
    media.setLyric(source, {
      content,
      translation: firstTranslation,
      translationFormat: "lrc",
    });
    await nextTick();
    const initial = lastLinesPayload();
    expect(native.setLines).toHaveBeenCalledTimes(1);

    status.lyricOffsetMs = 750;
    await nextTick();
    expect(native.setLines).toHaveBeenCalledTimes(2);
    const earlier = lastLinesPayload();
    expect(earlier.lines).toEqual(
      initial.lines.map((line) => ({ ...line, start: line.start - 750, end: line.end - 750 })),
    );
    expect(earlier.lines.map((line) => line.translation)).toEqual([
      "第一行译文",
      "第二行译文",
      "第三行译文",
    ]);

    status.lyricOffsetMs = 750;
    await nextTick();
    expect(native.setLines).toHaveBeenCalledTimes(2);

    status.lyricOffsetMs = -320;
    await nextTick();
    expect(native.setLines).toHaveBeenCalledTimes(3);
    expect(lastLinesPayload().lines).toEqual(
      initial.lines.map((line) => ({ ...line, start: line.start + 320, end: line.end + 320 })),
    );
  });

  it("横排显示设置切换后推送最新样式，已下发译文保持一致", async () => {
    const [{ useMediaStore }, { useSettingsStore }] = await Promise.all([
      import("@/stores/media"),
      import("@/stores/settings"),
    ]);
    const media = useMediaStore();
    const settings = useSettingsStore();
    media.setTrack(createTrack("style-switch"));
    media.setLyric(source, {
      content,
      translation: firstTranslation,
      translationFormat: "lrc",
    });
    await nextTick();
    expect(lastLinesPayload().lines.map((line) => line.translation)).toEqual([
      "第一行译文",
      "第二行译文",
      "第三行译文",
    ]);

    native.setStyle.mockClear();
    settings.system.desktopLyric.showTranslation = false;
    await vi.waitFor(() => expect(native.setStyle).toHaveBeenCalledTimes(1));
    expect(lastStylePayload()).toMatchObject({ vertical: false, showTranslation: false });

    settings.system.desktopLyric.orientation = "vertical";
    settings.system.desktopLyric.showTranslation = true;
    await vi.waitFor(() => expect(native.setStyle).toHaveBeenCalledTimes(2));
    expect(lastStylePayload()).toMatchObject({ vertical: true, showTranslation: true });
  });
});
