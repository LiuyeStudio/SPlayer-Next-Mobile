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
      player: { setFadeDuration: vi.fn() },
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
