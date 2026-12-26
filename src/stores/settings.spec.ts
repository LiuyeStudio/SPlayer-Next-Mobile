import { beforeEach, describe, expect, it, vi } from "vitest";
import { createPinia, setActivePinia } from "pinia";
import persistedstate from "pinia-plugin-persistedstate";
import { useSettingsStore } from "./settings";

/** 主进程桥的最小替身，store 初始化时会订阅这些通道 */
const stubApi = () => {
  const unsubscribe = () => () => {};
  Object.assign(window, {
    api: {
      config: {
        getAll: vi.fn().mockResolvedValue({}),
        set: vi.fn().mockResolvedValue(undefined),
      },
      desktopLyric: { onConfigChange: vi.fn(unsubscribe) },
      dynamicIsland: { onConfigChange: vi.fn(unsubscribe) },
      player: {
        setFadeDuration: vi.fn(),
        setAudioFocusEnabled: vi.fn().mockResolvedValue(undefined),
      },
      window: {
        onDesktopLyricVisibilityChange: vi.fn(unsubscribe),
        onDynamicIslandVisibilityChange: vi.fn(unsubscribe),
        onTaskbarLyricVisibilityChange: vi.fn(unsubscribe),
        isDesktopLyricOpen: vi.fn().mockResolvedValue(false),
        isDynamicIslandOpen: vi.fn().mockResolvedValue(false),
        isTaskbarLyricOpen: vi.fn().mockResolvedValue(false),
      },
    },
  });
};

/** 用真实持久化插件启动 pinia，水合行为与运行时一致 */
const mountStore = () => {
  setActivePinia(createPinia().use(persistedstate));
  return useSettingsStore();
};

beforeEach(() => {
  localStorage.clear();
  stubApi();
});

describe("通知栏歌词翻译显示设置", () => {
  it("缺省关闭，写入后 Pinia 立即更新并交给配置通道持久化", async () => {
    const store = mountStore();
    expect(store.system.system.notificationLyricShowTranslation).toBe(false);

    await store.setSystem("system.notificationLyricShowTranslation", true);

    expect(store.system.system.notificationLyricShowTranslation).toBe(true);
    expect(window.api.config.set).toHaveBeenCalledWith(
      "system.notificationLyricShowTranslation",
      true,
    );
  });
});

describe("音频焦点开关", () => {
  it("切换后立即写入配置并同步原生播放器", async () => {
    const store = mountStore();
    expect(store.system.player.audioFocusEnabled).toBe(true);

    await store.setSystem("player.audioFocusEnabled", false);

    expect(store.system.player.audioFocusEnabled).toBe(false);
    expect(window.api.config.set).toHaveBeenCalledWith("player.audioFocusEnabled", false);
    expect(window.api.player.setAudioFocusEnabled).toHaveBeenCalledWith(false);

    await store.setSystem("player.audioFocusEnabled", true);

    expect(window.api.player.setAudioFocusEnabled).toHaveBeenLastCalledWith(true);
  });
});

describe("侧边栏导航分组对账", () => {
  it("老存档缺少新增导航项时按默认顺序插入到前一项之后", () => {
    localStorage.setItem(
      "settings",
      JSON.stringify({
        appearance: {
          sidebarNavGroups: [
            {
              name: "",
              showName: false,
              keys: ["/", "/library", "/artists/local", "/albums/local"],
            },
            { name: "", showName: false, keys: ["/liked", "/settings"] },
          ],
        },
      }),
    );

    const store = mountStore();

    const groups = store.appearance.sidebarNavGroups;
    expect(groups[0].keys).toEqual([
      "/",
      "/library",
      "/artists/local",
      "/albums/local",
      "/playlists/local",
      "/folders",
      "/stats",
    ]);
  });
});
